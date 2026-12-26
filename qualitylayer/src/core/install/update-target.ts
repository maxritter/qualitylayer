// Which version an update goes to: the one asked for or the newest, as far as the licence's updates reach.

import { join } from "node:path"
import { status } from "#licence"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { readConfig } from "../config.ts"
import { ADD_UPDATES_URL } from "../licensing-client/links.ts"
import { effectiveChannel } from "../update/channel.ts"
import { dayOf, releaseDates } from "../update/release-dates.ts"
import { VERSION } from "../version.ts"
import { assetName, type Covers, compareVersions, newestRelease, publishedAt } from "./download.ts"

/** A version that is out and that the licence does not cover. */
export type Withheld = { version: string; until: number }

export type Target = {
  asset: string
  version: string
  /** When GitHub published it, where that was looked up. */
  published: number | null
  withheld?: Withheld
}

/** What a licence bought once may install. Every other licence and the trial get every version. */
export type UpdateRight = { until: number; covered: boolean; covers: NonNullable<Covers> } | null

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

export const outOfReach = (version: string, until: number): string =>
  `Version ${version} is out. Your updates ended on ${dayOf(until)}. Add a year of updates: ${ADD_UPDATES_URL}`

export const withheldError = (version: string, until: number): Result<never> =>
  err({
    code: "licence_required",
    message: outOfReach(version, until),
    url: ADD_UPDATES_URL,
    reason: "updates_ended",
    until,
  })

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
