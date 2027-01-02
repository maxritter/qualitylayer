// Where an artifact's versions lie: a folder per page beside its comments, with each version's facts, its
// text and, for a page of a folder, the page with what it loads.

import { rename } from "node:fs/promises"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  ARTIFACT_HISTORY_MAX_BYTES,
  ARTIFACT_SOURCE_MAX_BYTES,
  ARTIFACT_VERSIONS_KEPT,
} from "../home-caps.ts"
import { folderArtifactOf } from "./format.ts"
import { withoutDetails } from "./format-head.ts"
import type { ArtifactAttribution } from "./revision-attribution.ts"
import { type ArtifactHome, commentsHolder } from "./store.ts"
import { boundedRead, safeArtifactPath, sourceRevision } from "./workspace.ts"

export type ArtifactVersion = {
  version: number
  id: string
  revision: string
  at: number
  title: string
  /** What the agent said it changed, in one line. */
  note?: string
  recordedBy?: ArtifactAttribution
  /** The person made it in the App. */
  byYou?: true
  /** A page of a folder that was kept without the files beside it: it is drawn with today's. */
  bare?: true
}
export type Kept = ArtifactVersion & {
  /** What the page shows, and what it shows with its folder's files: the same again is no new version. */
  look: string
  whole?: string
  /** The time of editing that made it: what follows in it is still the same version. */
  edit?: string
  /** What "Use this version" wrote over, for its Undo. */
  over?: string
  /** The artifact and number it had before artifacts were joined. */
  from?: { file: string; version: number }
}

const META = /^(\d{4,})\.json$/
export const look = (html: string) => sourceRevision(withoutDetails(html))
const entry = (version: number, kind: "json" | "html" | "page.html") =>
  `${String(version).padStart(4, "0")}.${kind}`
export const numbersIn = (names: readonly string[]) =>
  names.flatMap((name) => META.exec(name)?.[1] ?? []).map(Number)

export const versionsRoot = (ctx: Ctx, home: ArtifactHome) =>
  join(commentsHolder(ctx, home).runtimeDir, "versions")
export const versionsDir = (ctx: Ctx, home: ArtifactHome, file: string) =>
  join(versionsRoot(ctx, home), file.replaceAll("/", "~"))

export const withVersions = async <T>(
  ctx: Ctx,
  home: ArtifactHome,
  act: () => Promise<T>,
): Promise<T> => {
  const lock = join(commentsHolder(ctx, home).runtimeDir, "versions.lock")
  await safeArtifactPath(ctx, ctx.home, lock)
  await ctx.fs.mkdir(commentsHolder(ctx, home).runtimeDir)
  return ctx.fs.withLock(lock, act)
}

/** The versions in one folder, the oldest first. */
export async function readKept(ctx: Ctx, dir: string): Promise<Kept[]> {
  const rows: Kept[] = []
  for (const number of numbersIn(await ctx.fs.readdir(dir).catch(() => []))) {
    try {
      const path = join(dir, entry(number, "json"))
      await safeArtifactPath(ctx, ctx.home, path)
      const row = JSON.parse(await boundedRead(ctx, path, 64 * 1024)) as Kept
      if (row.version === number && typeof row.revision === "string") rows.push(row)
    } catch {
      // One that cannot be read leaves the others.
    }
  }
  return rows.sort((a, b) => a.version - b.version)
}

export const textAt = (ctx: Ctx, dir: string, version: number, kind: "html" | "page.html") =>
  boundedRead(ctx, join(dir, entry(version, kind)), ARTIFACT_SOURCE_MAX_BYTES * 2)

export async function write(ctx: Ctx, dir: string, row: Kept, html: string, page?: string) {
  await safeArtifactPath(ctx, ctx.home, dir)
  await ctx.fs.mkdir(dir)
  const put = (kind: "json" | "html" | "page.html", text: string) =>
    ctx.fs.atomicWrite(join(dir, entry(row.version, kind)), text)
  await put("html", html)
  if (page !== undefined) await put("page.html", page)
  await put("json", `${JSON.stringify(row)}\n`)
}

export async function drop(ctx: Ctx, dir: string, version: number) {
  for (const kind of ["json", "html", "page.html"] as const)
    await ctx.fs.remove(join(dir, entry(version, kind)))
}

/** The oldest versions of this one artifact go past its own limits; the newest always stays. */
export async function trim(ctx: Ctx, dir: string) {
  const names = await ctx.fs.readdir(dir)
  const numbers = numbersIn(names).sort((a, b) => b - a)
  let bytes = 0
  for (const [at, number] of numbers.entries()) {
    for (const kind of ["html", "page.html"] as const)
      bytes += (await ctx.fs.stat?.(join(dir, entry(number, kind))))?.size ?? 0
    if (at > 0 && (at >= ARTIFACT_VERSIONS_KEPT || bytes > ARTIFACT_HISTORY_MAX_BYTES))
      await drop(ctx, dir, number)
  }
}

export const START = "start"
/** The template's own words, both still there: nobody drew on it yet. */
export const isTemplate = (html: string) =>
  html.includes("<!-- draw it here, in the project's own design system -->") &&
  html.includes("One sentence on what this part shows.")

export async function move(ctx: Ctx, from: string, to: string) {
  for (const path of [from, to]) await safeArtifactPath(ctx, ctx.home, path)
  if (!(await ctx.fs.exists(from))) return
  await ctx.fs.remove(to)
  await rename(from, to)
}

/** A renamed page takes its versions along. */
export const moveVersions = (ctx: Ctx, home: ArtifactHome, from: string, to: string) =>
  withVersions(ctx, home, () => move(ctx, versionsDir(ctx, home, from), versionsDir(ctx, home, to)))

/** Of a deleted draft: aside with its receipt, so another artifact of that name begins at 1, and back. */
export async function trashVersions(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  change: { deleted: string } | { restored: string },
) {
  const root = versionsRoot(ctx, home)
  const folder = folderArtifactOf(file)
  const key = (folder ? `${folder.root}/${folder.name}/` : file).replaceAll("/", "~")
  const aside = `deleted-${"deleted" in change ? change.deleted : change.restored}~`
  const from = "deleted" in change ? key : `${aside}${key}`
  await withVersions(ctx, home, async () => {
    for (const name of await ctx.fs.readdir(root).catch(() => [])) {
      if (folder ? !name.startsWith(from) : name !== from) continue
      const to = "deleted" in change ? `${aside}${name}` : name.slice(aside.length)
      await move(ctx, join(root, name), join(root, to))
    }
  })
}

/** Beside the versions: the artifacts that became earlier ones, and those that will at the next show. */
export const JOINED = "joined.json"
export const AFTER = "after.json"
/** An artifact that became earlier versions, and where its own files wait in Recently deleted. */
export type Joined = { file: string; trash?: string }

export const readJoined = async (ctx: Ctx, dir: string, name = JOINED): Promise<Joined[]> => {
  try {
    const rows = JSON.parse(await boundedRead(ctx, join(dir, name), 64 * 1024)) as Joined[]
    return Array.isArray(rows) ? rows.filter((row) => typeof row.file === "string") : []
  } catch {
    return []
  }
}
export const writeJoined = (ctx: Ctx, dir: string, rows: Joined[], name = JOINED) =>
  ctx.fs.atomicWrite(join(dir, name), `${JSON.stringify(rows)}\n`)

/** The file a version's picture is drawn from: the page with what it loads, where it has that. */
export async function versionPicture(ctx: Ctx, dir: string, version: number) {
  for (const kind of ["page.html", "html"] as const) {
    const path = join(dir, entry(version, kind))
    const size = (await ctx.fs.stat?.(path))?.size
    if (size !== undefined) return { path, size }
  }
  return { path: join(dir, entry(version, "html")), size: 0 }
}
