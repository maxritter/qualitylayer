// Self-update flow: release resolution, verified download, atomic swap, and rollback on failure.

import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { chmod, copyFile, mkdir, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { status } from "#licence"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { readConfig } from "../config.ts"
import { ADD_UPDATES_URL } from "../licensing-client/links.ts"
import { removeAfterExit, windows } from "../platform.ts"
import { effectiveChannel } from "../update/channel.ts"
import { dayOf, releaseDates } from "../update/release-dates.ts"
import { readUpdate } from "../update/state.ts"
import { VERSION } from "../version.ts"
import {
  assetName,
  type Covers,
  compareVersions,
  downloadBinary,
  newestRelease,
  publishedAt,
  releaseNotes,
} from "./download.ts"
import { type InstallInternals, install } from "./install.ts"
import {
  canonical,
  checkedManifest,
  fileHash,
  installerTransaction,
  persistManifest,
  replaceBinary,
  validateInstallHome,
} from "./install-common.ts"
import { checkManifest } from "./manifest.ts"
import { agentEntry, appMain, startApp } from "./where.ts"

export type UpdateReport = {
  from: string
  to: string
  updated: boolean
  message: string
  /** The release's notes (its CHANGELOG section), when they could be read. */
  notes?: string | null
  /** The App is doing the update. */
  app?: boolean
  /** A newer version that came out after this licence's updates ended. */
  withheld?: { version: string; until: number }
}

type Target = {
  asset: string
  version: string
  /** When GitHub published it, where that was looked up. */
  published: number | null
  withheld?: UpdateReport["withheld"]
}

/** What a licence bought once may install. Every other licence and the trial get every version. */
type UpdateRight = { until: number; covered: boolean; covers: NonNullable<Covers> } | null

/**
 * What the desktop updater goes by, for a licence that cannot be judged here: a command run with
 * sudo, a hardware id that does not read, a home copied from another computer.
 */
async function updatesHint(ctx: Ctx): Promise<{ until: number; covered: boolean } | null> {
  try {
    const file = JSON.parse(await ctx.fs.readFile(join(ctx.home, "licence.json"))) as {
      state?: { updatesUntil?: unknown }
    }
    const until = file.state?.updatesUntil
    return typeof until === "number" && Number.isFinite(until) ? { until, covered: true } : null
  } catch {
    return null
  }
}

export async function updateRight(ctx: Ctx): Promise<UpdateRight> {
  const updates = (await status(ctx)).updates ?? (await updatesHint(ctx))
  if (!updates) return null
  const dates = await releaseDates(ctx)
  // The site's list has the date a version is judged by; GitHub's own is a little later, never earlier.
  const covers = (version: string, published: number | null) => {
    const at = dates[version] ?? published
    return at === null ? compareVersions(version, VERSION) <= 0 : at <= updates.until
  }
  return { ...updates, covers }
}

const outOfReach = (version: string, until: number): string =>
  `Version ${version} is out. Your updates ended on ${dayOf(until)}. Add a year of updates: ${ADD_UPDATES_URL}`

const withheldError = (version: string, until: number): Result<never> =>
  err({
    code: "licence_required",
    message: outOfReach(version, until),
    url: ADD_UPDATES_URL,
    reason: "updates_ended",
    until,
  })

/** The new binary writes its own skill (the text travels with the version); on failure the kept one returns. */
async function refreshOrRestore(
  binary: string,
  previous: string,
  kept: boolean,
  version: string,
): Promise<Result<void>> {
  const refreshed = spawnSync(binary, ["install", "--refresh", "--json"], {
    env: process.env,
    encoding: "utf8",
  })
  if (refreshed.status === 0) return ok(undefined)
  const restored = kept
    ? await replaceBinary(previous, binary).then(
        () => true,
        () => false,
      )
    : false
  return err({
    code: "bad_args",
    message: restored
      ? `QualityLayer ${version} could not set up its skills and hooks, so ${VERSION} was kept: ${refreshed.stderr || refreshed.stdout}`
      : `updated the binary, but refreshing the skills failed: ${refreshed.stderr || refreshed.stdout}`,
  })
}

async function replaceInstalledBinary(
  ctx: Ctx,
  binary: string,
  bytes: Uint8Array,
): Promise<Result<void>> {
  return installerTransaction(ctx, async (locked, home) => {
    const latest = await checkedManifest(locked, home)
    if (!latest.ok) return latest
    if (latest.data === null)
      return err({
        code: "bad_args",
        message: "the installation was removed during update; retry install",
      })
    const temporary = `${binary}.qualitylayer-new`
    await mkdir(dirname(binary), { recursive: true })
    await writeFile(temporary, bytes)
    await chmod(temporary, 0o755)
    const retired = await replaceBinary(temporary, binary)
    const retiredHash = retired === null ? null : await fileHash(retired)
    if (retired !== null && retiredHash !== null)
      await persistManifest(locked, {
        ...latest.data,
        entries: [...latest.data.entries, { kind: "file", path: retired, sha256: retiredHash }],
      })
    return ok(undefined)
  })
}

async function swapBinary(ctx: Ctx, version: string, bytes: Uint8Array): Promise<Result<void>> {
  const binary = agentEntry(ctx)
  const previous = `${binary}.qualitylayer-previous`
  const kept = existsSync(binary) ? await copyFile(binary, previous).then(() => true) : false
  const replaced = await replaceInstalledBinary(ctx, binary, bytes)
  if (!replaced.ok) {
    if (kept) await rm(previous, { force: true })
    return replaced
  }
  const refreshed = await refreshOrRestore(binary, previous, kept, version)
  if (!refreshed.ok) return refreshed
  if (kept) await rm(previous, { force: true }).catch(() => removeAfterExit(previous))
  return ok(undefined)
}

async function validateUpdateManifest(ctx: Ctx): Promise<Result<void>> {
  const home = validateInstallHome(ctx)
  if (!home.ok) return home
  const read = await checkedManifest(ctx, home.data)
  if (!read.ok) return read
  if (read.data === null)
    return err({
      code: "bad_args",
      message: windows
        ? "QualityLayer is not installed here; run install.ps1 first"
        : "QualityLayer is not installed here; run install.sh first",
    })
  const problem = checkManifest(home.data, read.data)
  return problem !== null
    ? err({ code: "bad_args", message: `the manifest is unsafe: ${problem}` })
    : ok(undefined)
}

async function handOffToAppUpdate(ctx: Ctx, main: string): Promise<Result<UpdateReport>> {
  if (!existsSync(main))
    return err({
      code: "bad_args",
      message: `The QualityLayer App is no longer at ${main}. Open the App to update it, or download the latest from https://qualitylayer.dev/download.`,
    })
  startApp(main, ["--update"])
  const known = await readUpdate(ctx)
  const pending = known.available !== null && compareVersions(known.available, VERSION) > 0
  return ok({
    from: VERSION,
    to: pending ? (known.available as string) : VERSION,
    updated: false,
    app: pending,
    notes: pending ? known.notes : null,
    ...(known.withheld === undefined ? {} : { withheld: known.withheld }),
    message:
      known.withheld === undefined
        ? "The QualityLayer App updates itself."
        : outOfReach(known.withheld.version, known.withheld.until),
  })
}

export async function resolveUpdateTarget(
  ctx: Ctx,
  requested: string | undefined,
  right: UpdateRight,
): Promise<Result<Target>> {
  const asset = assetName()
  if (asset === null)
    return err({ code: "bad_args", message: `no release for ${process.platform}-${process.arch}` })
  const explicit = requested?.replace(/^v/, "")
  if (explicit !== undefined) {
    const published = right === null ? null : await publishedAt(ctx, explicit)
    return right === null || right.covers(explicit, published)
      ? ok({ asset, version: explicit, published })
      : withheldError(explicit, right.until)
  }
  const channel = effectiveChannel((await readConfig(ctx)).updates.channel, VERSION)
  const found = await newestRelease(ctx, asset, channel, right?.covers ?? null)
  if (!found.ok) return found
  const { newest, covered } = found.data
  if (right === null) return ok({ asset, version: newest, published: null })
  return withinRight(asset, newest, covered, right.until)
}

/** The newest version the licence covers, naming a newer one it does not. */
function withinRight(
  asset: string,
  newest: string,
  covered: Pick<Target, "version" | "published"> | null,
  until: number,
): Result<Target> {
  if (covered === null) return withheldError(newest, until)
  const target = { asset, ...covered }
  return ok(
    covered.version === newest ? target : { ...target, withheld: { version: newest, until } },
  )
}

/** What the person reads when nothing was installed: up to date, or as far as the licence goes. */
export function restingMessage(target: Target, right: UpdateRight): string {
  if (right?.covered === false)
    return `This version came out after your updates ended on ${dayOf(right.until)}. Go back to the version you keep with: qualitylayer update --version ${target.version} --force. Or add a year of updates: ${ADD_UPDATES_URL}`
  return target.withheld === undefined
    ? `QualityLayer ${VERSION} is up to date.`
    : outOfReach(target.withheld.version, target.withheld.until)
}

/** An older version asked for by name: an update does not go back, the installer does. */
function goingBack(version: string | undefined, force: boolean | undefined): Result<never> | null {
  const older = version?.replace(/^v/, "") ?? ""
  if (force || !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(older)) return null
  if (compareVersions(older, VERSION) >= 0) return null
  const command = windows
    ? `$env:VERSION='${older}'; irm https://qualitylayer.dev/install.ps1 | iex`
    : `curl -fsSL https://qualitylayer.dev/install.sh | VERSION=${older} bash`
  return err({
    code: "bad_args",
    message: `To go back from ${VERSION} to ${older}, run: ${command}`,
  })
}

async function applyStandaloneUpdate(
  ctx: Ctx,
  target: Target,
  right: UpdateRight,
  { force, internal }: { force: boolean; internal: InstallInternals },
): Promise<Result<UpdateReport>> {
  const { asset, version } = target
  const withheld = target.withheld === undefined ? {} : { withheld: target.withheld }
  if (!force && compareVersions(version, VERSION) <= 0) {
    const refreshed = await install(ctx, { source: agentEntry(ctx) }, internal)
    return refreshed.ok
      ? ok({
          from: VERSION,
          to: version,
          updated: false,
          ...withheld,
          message: restingMessage(target, right),
        })
      : refreshed
  }
  const downloaded = await downloadBinary(ctx, version, asset)
  if (!downloaded.ok) return downloaded
  // Asked again before anything is replaced: the licence may have changed during the download.
  const now = await updateRight(ctx)
  if (now !== null && !now.covers(version, target.published))
    return withheldError(version, now.until)
  const swapped = await swapBinary(ctx, version, downloaded.data.bytes)
  return swapped.ok
    ? ok({
        from: VERSION,
        to: version,
        updated: true,
        ...withheld,
        notes: await releaseNotes(ctx, version),
        message: `Updated QualityLayer ${VERSION} → ${version}.${target.withheld === undefined ? "" : ` ${outOfReach(target.withheld.version, target.withheld.until)}`}`,
      })
    : swapped
}

export async function update(
  given: Ctx,
  options: { version?: string; force?: boolean },
  internal: InstallInternals = {},
): Promise<Result<UpdateReport>> {
  const ctx = canonical(given)
  const valid = await validateUpdateManifest(ctx)
  if (!valid.ok) return valid
  const back = goingBack(options.version, options.force)
  if (back !== null) return back
  const main = await appMain(ctx)
  if (main !== null) return handOffToAppUpdate(ctx, main)
  const right = await updateRight(ctx)
  const target = await resolveUpdateTarget(ctx, options.version, right)
  if (!target.ok) return target
  return applyStandaloneUpdate(ctx, target.data, right, {
    force: options.force === true,
    internal,
  })
}
