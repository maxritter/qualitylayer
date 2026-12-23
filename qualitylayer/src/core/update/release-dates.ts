// When each version came out, from the website's release list. A licence bought once covers the
// versions up to a date, so the updater and the "not covered" answer look a version up here. The
// dates are kept in the home folder, so the answer is there without a connection too.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { siteUrl } from "../licensing-client/endpoints.ts"
import { compareVersions } from "./versions.ts"

export type ReleaseDates = Record<string, number>

const MAX_BYTES = 4 * 1024 * 1024
const keptPath = (ctx: Ctx) => join(ctx.home, "release-dates.json")

function datesOf(value: unknown): ReleaseDates {
  const listed = (value as { releases?: unknown } | null)?.releases
  if (typeof listed !== "object" || listed === null) return {}
  return Object.fromEntries(
    Object.entries(listed).flatMap(([version, date]) => {
      const at = typeof date === "string" ? Date.parse(date) : Number.NaN
      return /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version) && Number.isFinite(at)
        ? [[version, at]]
        : []
    }),
  )
}

/** The dates kept from the last look; empty before the first. */
async function keptDates(ctx: Ctx): Promise<ReleaseDates> {
  try {
    return datesOf(JSON.parse(await ctx.fs.readFile(keptPath(ctx))))
  } catch {
    return {}
  }
}

/** The dates qualitylayer.dev lists now, or the kept ones when it does not answer. */
export async function releaseDates(ctx: Ctx): Promise<ReleaseDates> {
  try {
    const response = await ctx.http.fetch(siteUrl(ctx.env, "/app/releases.json"), {
      headers: { accept: "application/json", "user-agent": "qualitylayer-updater" },
      signal: AbortSignal.timeout(8_000),
    })
    const text = response.ok ? await response.text() : ""
    const dates = Buffer.byteLength(text) <= MAX_BYTES ? datesOf(JSON.parse(text)) : {}
    if (Object.keys(dates).length === 0) return await keptDates(ctx)
    const releases = Object.fromEntries(
      Object.entries(dates).map(([version, at]) => [version, new Date(at).toISOString()]),
    )
    await ctx.fs.atomicWrite(keptPath(ctx), `${JSON.stringify({ releases })}\n`).catch(() => {})
    return dates
  } catch {
    return keptDates(ctx)
  }
}

/** The lasting right to a version starts with 16: an older one is no way back. */
const FIRST_LASTING_MAJOR = 16

/** The newest stable version that came out by `until`, from the kept dates; undefined when none is known. */
export async function coveredVersion(ctx: Ctx, until: number): Promise<string | undefined> {
  return Object.entries(await keptDates(ctx))
    .filter(
      ([version, at]) =>
        !version.includes("-") &&
        Number(version.split(".")[0]) >= FIRST_LASTING_MAJOR &&
        at <= until,
    )
    .map(([version]) => version)
    .sort(compareVersions)
    .at(-1)
}

/** A day as the update messages name it: "22 December 2027". */
export const dayOf = (at: number): string =>
  new Date(at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
