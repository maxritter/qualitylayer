// Self-update flow: release resolution, verified download, atomic swap, and rollback on failure.

import { existsSync } from "node:fs"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { ADD_UPDATES_URL } from "../licensing-client/links.ts"
import { windows } from "../platform.ts"
import { dayOf } from "../update/release-dates.ts"
import { readUpdate } from "../update/state.ts"
import { VERSION } from "../version.ts"
import { compareVersions, downloadBinary, releaseNotes } from "./download.ts"
import { type InstallInternals, install } from "./install.ts"
import { canonical, checkedManifest, validateInstallHome } from "./install-common.ts"
import { checkManifest } from "./manifest.ts"
import { swapBinary } from "./update-swap.ts"
import {
  outOfReach,
  resolveUpdateTarget,
  type Target,
  type UpdateRight,
  updateRight,
  type Withheld,
  withheldError,
} from "./update-target.ts"
import { agentEntry, appMain, startApp } from "./where.ts"

export { resolveUpdateTarget, updateRight } from "./update-target.ts"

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
  withheld?: Withheld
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
