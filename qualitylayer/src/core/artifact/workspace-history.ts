import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import {
  ARTIFACT_HISTORY_MAX_BYTES,
  ARTIFACT_REVISIONS_KEPT,
  ARTIFACT_SOURCE_MAX_BYTES,
  capFolder,
} from "../home-caps.ts"
import { artifactMeta } from "./format.ts"
import { type ArtifactAttribution, attribution, validAttribution } from "./revision-attribution.ts"
import { type ArtifactHome, commentsHolder } from "./store.ts"
import { artifactVersions, findVersion } from "./versions.ts"
import { keepStart } from "./versions-keep.ts"
import type { ArtifactVersion } from "./versions-store.ts"
import {
  type ArtifactSource,
  boundedRead,
  checkedPath,
  failure,
  readArtifactSource,
  safeArtifactPath,
  sourceRevision,
} from "./workspace.ts"
import { readyIndex } from "./workspace-lock.ts"

export type { ArtifactAttribution } from "./revision-attribution.ts"
export type ArtifactRevision = {
  id: string
  file: string
  revision: string
  at: number
  action: string
  title: string
  /** Who recorded this snapshot, not an inferred author of externally edited source. */
  recordedBy?: ArtifactAttribution
}
export type ArtifactHistory = {
  /** What was shown to the person, the newest first. */
  versions: ArtifactVersion[]
  /** What Undo needs besides: saves in between, and the template it began as. */
  revisions: ArtifactRevision[]
  current?: { revision: string; updated: number }
}
export type SavedRevision = ArtifactRevision & { html: string }

const REVISION_FILE = /^\d{13}-[0-9a-f]{64}\.json$/

export const historyDir = (ctx: Ctx, home: ArtifactHome) =>
  join(commentsHolder(ctx, home).runtimeDir, "revisions")

function parseSavedRevision(name: string, text: string): ArtifactRevision | null {
  try {
    const saved = JSON.parse(text) as SavedRevision
    const hasStrings =
      typeof saved.html === "string" &&
      typeof saved.file === "string" &&
      typeof saved.title === "string" &&
      typeof saved.action === "string"
    if (
      !hasStrings ||
      saved.id !== name.slice(0, -5) ||
      saved.revision !== sourceRevision(saved.html) ||
      !Number.isFinite(saved.at)
    )
      return null
    const { html: _html, recordedBy: _recordedBy, ...metadata } = saved
    const recordedBy = validAttribution(saved.recordedBy)
    return { ...metadata, ...(recordedBy ? { recordedBy } : {}) }
  } catch {
    /* A malformed record does not erase the remaining history. */
    return null
  }
}

async function readHistoryEntry(ctx: Ctx, dir: string, name: string) {
  const path = join(dir, name)
  await safeArtifactPath(ctx, ctx.home, path)
  const text = await boundedRead(ctx, path, ARTIFACT_SOURCE_MAX_BYTES * 6 + 4096).catch(() => "")
  return parseSavedRevision(name, text)
}

/** The kept versions of every file here by name, the newest first: a name begins with its time. */
async function historyNames(ctx: Ctx, home: ArtifactHome): Promise<string[]> {
  const dir = historyDir(ctx, home)
  await safeArtifactPath(ctx, ctx.home, dir)
  const names = await ctx.fs.readdir(dir).catch(() => [])
  return names.filter((name) => REVISION_FILE.test(name)).sort((a, b) => b.localeCompare(a))
}

async function readHistoryEntries(ctx: Ctx, home: ArtifactHome): Promise<ArtifactRevision[]> {
  const all: ArtifactRevision[] = []
  for (const name of await historyNames(ctx, home)) {
    const parsed = await readHistoryEntry(ctx, historyDir(ctx, home), name)
    if (parsed !== null) all.push(parsed)
  }
  return all.sort((a, b) => b.at - a.at || b.id.localeCompare(a.id))
}

/** Whether the newest text kept of this page is this very one. Reads no further than to that one. */
export async function isNewestKept(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  html: string,
): Promise<boolean> {
  const revision = sourceRevision(html)
  if ((await artifactVersions(ctx, home, file))[0]?.revision === revision) return true
  for (const name of await historyNames(ctx, home)) {
    const kept = await readHistoryEntry(ctx, historyDir(ctx, home), name)
    if (kept?.file === file) return kept.revision === revision
  }
  return false
}

export async function artifactHistory(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
): Promise<Result<ArtifactHistory>> {
  try {
    const path = await checkedPath(ctx, home, file)
    const current = await readArtifactSource(ctx, home, file)
    const stamp = current.ok ? await ctx.fs.stat?.(path) : null
    return ok({
      versions: await artifactVersions(ctx, home, file),
      revisions: (await readHistoryEntries(ctx, home)).filter((r) => r.file === file),
      ...(current.ok
        ? { current: { revision: current.data.revision, updated: stamp?.mtimeMs ?? 0 } }
        : {}),
    })
  } catch (cause) {
    return failure(cause)
  }
}

export async function keepArtifactRevision(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  action = "kept",
): Promise<Result<ArtifactSource>> {
  const source = await readArtifactSource(ctx, home, file)
  if (!source.ok) return source
  try {
    await rememberRevision({ ctx, home, file, html: source.data.html, action })
    return source
  } catch (cause) {
    return failure(cause)
  }
}

/** An artifact was just made, under the lock: what it began as is kept for Undo and is no version. */
export async function keepArtifactStart(ctx: Ctx, home: ArtifactHome, file: string) {
  const source = await keepArtifactRevision(ctx, home, file, "started")
  if (source.ok) await keepStart({ ctx, home, file }, source.data.html)
  return source
}

/** Record pages as they are now, except one that is kept so already: any editor's change stays reachable. */
export async function keepChangedRevisions(
  ctx: Ctx,
  home: ArtifactHome,
  files: readonly string[],
  attribute: boolean,
): Promise<void> {
  for (const file of files) {
    const source = await readArtifactSource(ctx, home, file)
    if (!source.ok || (await isNewestKept(ctx, home, file, source.data.html))) continue
    const { html } = source.data
    await rememberRevision({ ctx, home, file, html, action: "changed", attribute })
  }
}

export type RememberInput = {
  ctx: Ctx
  home: ArtifactHome
  file: string
  html: string
  action: string
  attribute?: boolean
}

async function trimHistoryBytes(ctx: Ctx, dir: string): Promise<void> {
  // Large pages: the oldest revisions go once the folder holds more than its byte budget. The names
  // start with their time, so they sort oldest first; the revision just written always stays.
  const stat = ctx.fs.stat
  if (stat === undefined) return
  const kept = (await ctx.fs.readdir(dir).catch(() => []))
    .filter((n) => REVISION_FILE.test(n))
    .sort((a, b) => a.localeCompare(b))
  const sizes = await Promise.all(
    kept.map(async (name) => (await stat(join(dir, name)).catch(() => null))?.size ?? 0),
  )
  let total = sizes.reduce((sum, size) => sum + size, 0)
  for (let i = 0; i < kept.length - 1 && total > ARTIFACT_HISTORY_MAX_BYTES; i++) {
    await ctx.fs.remove(join(dir, kept[i] as string)).catch(() => {})
    total -= sizes[i] as number
  }
}

export async function rememberRevision({
  ctx,
  home,
  file,
  html,
  action,
  attribute = true,
}: RememberInput): Promise<void> {
  const dir = historyDir(ctx, home)
  await safeArtifactPath(ctx, ctx.home, dir)
  await readyIndex(ctx, home)
  await ctx.fs.mkdir(dir)
  const revision = sourceRevision(html)
  const at = ctx.clock.now()
  const id = `${at}-${sourceRevision(`${file}\n${action}\n${revision}`)}`
  const recordedBy = attribute ? attribution(ctx, home) : undefined
  const saved: SavedRevision = {
    id,
    file,
    revision,
    html,
    at,
    action,
    title: artifactMeta(html).title,
    ...(recordedBy ? { recordedBy } : {}),
  }
  const path = join(dir, `${id}.json`)
  await safeArtifactPath(ctx, ctx.home, path)
  await ctx.fs.atomicWrite(path, `${JSON.stringify(saved)}\n`)
  await capFolder(ctx, dir, ARTIFACT_REVISIONS_KEPT, (n) => REVISION_FILE.test(n))
  await trimHistoryBytes(ctx, dir)
}

export async function resolveRestoredHtml(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  revisionId: string,
): Promise<Result<string>> {
  const version = await findVersion(ctx, home, file, revisionId)
  if (version) return ok(version.html)
  if (!/^\d{13}-[0-9a-f]{64}$/.test(revisionId))
    return err({ code: "bad_args", message: "No such revision for this artifact" })
  const stored = join(historyDir(ctx, home), `${revisionId}.json`)
  await safeArtifactPath(ctx, ctx.home, stored)
  if (!(await ctx.fs.exists(stored)))
    return err({
      code: "bad_args",
      message: "That version is no longer kept. Nothing was changed.",
    })
  const saved = JSON.parse(
    await boundedRead(ctx, stored, ARTIFACT_SOURCE_MAX_BYTES * 6 + 4096),
  ) as SavedRevision
  if (
    saved.file !== file ||
    saved.id !== revisionId ||
    typeof saved.html !== "string" ||
    saved.revision !== sourceRevision(saved.html)
  )
    return err({ code: "bad_args", message: "No such revision for this artifact" })
  return ok(saved.html)
}

/** An earlier text of this file from its revision history; undefined when it is not kept. */
export async function keptText(ctx: Ctx, home: ArtifactHome, file: string, revision: string) {
  const history = await artifactHistory(ctx, home, file)
  const all = history.ok ? [...history.data.versions, ...history.data.revisions] : []
  for (const { id } of all.filter((each) => each.revision === revision)) {
    const kept = await resolveRestoredHtml(ctx, home, file, id).catch(() => null)
    if (kept?.ok && sourceRevision(kept.data) === revision) return kept.data
  }
  return undefined
}
