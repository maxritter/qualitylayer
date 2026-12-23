import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  RELEASE_LIST_MAX_BYTES,
  RELEASE_NOTES_KEPT,
  RELEASE_NOTES_MAX_BYTES,
} from "../home-caps.ts"
import { releaseApi } from "../install/download.ts"
import type { Release } from "./notes.ts"

const FRESH_MS = 5 * 60_000

const isoTime = (value: unknown): string | null =>
  typeof value === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) &&
  Number.isFinite(Date.parse(value))
    ? value
    : null

const VERSION_TAG = /^v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)$/

/** GitHub's release list as notes: drafts and tags that are no version stay out. A list with no
 *  usable release is malformed, so it never replaces a good offline copy. */
function githubReleases(value: unknown): Release[] {
  if (!Array.isArray(value)) throw new Error("Invalid releases")
  const notes = value
    .flatMap((row: unknown) => {
      if (row === null || typeof row !== "object") return []
      const r = row as Record<string, unknown>
      const version = VERSION_TAG.exec(typeof r.tag_name === "string" ? r.tag_name : "")?.[1]
      if (version === undefined || r.draft === true) return []
      const published = isoTime(r.published_at)
      return [
        {
          version,
          label: typeof r.name === "string" && r.name.trim() !== "" ? r.name.trim() : version,
          notes: typeof r.body === "string" ? r.body : "",
          ...(published !== null ? { published } : {}),
        },
      ]
    })
    .slice(0, RELEASE_NOTES_KEPT)
  if (notes.length === 0) throw new Error("No valid releases")
  return notes
}

/** The offline copy, as it was written: every row whole, or none of it. */
function storedReleases(value: unknown): Release[] {
  if (!Array.isArray(value) || value.length > RELEASE_NOTES_KEPT)
    throw new Error("Invalid releases")
  return value.map((row: unknown) => {
    if (row === null || typeof row !== "object") throw new Error("Invalid release")
    const r = row as Record<string, unknown>
    if (
      typeof r.version !== "string" ||
      !VERSION_TAG.test(r.version) ||
      typeof r.label !== "string" ||
      typeof r.notes !== "string"
    )
      throw new Error("Invalid release")
    const published = isoTime(r.published)
    return {
      version: r.version,
      label: r.label,
      notes: r.notes,
      ...(published !== null ? { published } : {}),
    }
  })
}

/** Read only when About opens. A bounded GitHub snapshot survives offline use; no timer polls. */
export async function publishedReleases(ctx: Ctx): Promise<Release[]> {
  const path = join(ctx.home, "release-notes.json")
  let cached: { at: number; notes: Release[] } | null = null
  try {
    const text = await ctx.fs.readFile(path)
    if (Buffer.byteLength(text) > RELEASE_NOTES_MAX_BYTES)
      throw new Error("Release cache too large")
    const stored = JSON.parse(text) as { at?: unknown; notes?: unknown }
    if (typeof stored.at === "number" && Number.isFinite(stored.at))
      cached = { at: stored.at, notes: storedReleases(stored.notes) }
  } catch {
    /* no usable offline copy */
  }
  const age = cached === null ? Infinity : ctx.clock.now() - cached.at
  if (cached !== null && age >= 0 && age < FRESH_MS) return cached.notes
  try {
    const response = await ctx.http.fetch(releaseApi(ctx), {
      headers: { accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(8_000),
    })
    if (!response.ok) throw new Error("Releases unavailable")
    const text = await response.text()
    if (Buffer.byteLength(text) > RELEASE_LIST_MAX_BYTES)
      throw new Error("Release response too large")
    const notes = githubReleases(JSON.parse(text))
    try {
      const copy = JSON.stringify({ at: ctx.clock.now(), notes })
      if (Buffer.byteLength(copy) <= RELEASE_NOTES_MAX_BYTES) await ctx.fs.atomicWrite(path, copy)
    } catch {
      /* a read-only home still permits online reading */
    }
    return notes
  } catch {
    if (cached !== null) return cached.notes
    throw new Error("Release notes could not be loaded from GitHub.")
  }
}
