// The Plan's own pictures: each artifact a Plan shows is captured once per source
// revision into the task folder's assets/, named by that revision, so 01-plan.md links a picture of
// exactly the source it names. A picture never follows a later edit: a changed source has another
// revision and so another file, and the old picture stays what it was. QualityLayer writes the link
// between the artifact's own markers, which never expire an approval.

import { createHash } from "node:crypto"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { marked, type Token, type Tokens } from "marked"
import type { Ctx } from "../ctx.ts"
import { artifactMeta } from "./artifact/format.ts"
import { type ArtifactReference, parseArtifactReference } from "./artifact/reference.ts"
import { artifactReferenceRevision, artifactReferenceSource } from "./artifact/reference-source.ts"
import { parseMarkers } from "./docs/markers.ts"
import { NAMES } from "./docs/names.ts"
import { pictureProblem } from "./plan-export-picture.ts"
import type { Task } from "./task/store.ts"

export const ASSETS_DIR = "assets"

/** One page to draw: its HTML and width, and the part of it wanted when the reference names a section. */
export type RenderJob = { html: string; width: number; section?: string }
/** One picture, or the reason there is none, per job and in the jobs' order. */
export type Renderer = (jobs: RenderJob[]) => Promise<(Uint8Array | Error)[]>

type Home = { taskDir: string; repoRoot: string | null }
const homeOf = (task: Pick<Task, "dir" | "repoRoot">): Home => ({
  taskDir: task.dir,
  repoRoot: task.repoRoot,
})

const safeName = (text: string): string =>
  text
    .toLowerCase()
    .replace(/\.html$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48) || "artifact"

/** The source revision a picture stands for: the bound revision, else the page's own digest. */
async function revisionOf(ctx: Ctx, home: Home, reference: ArtifactReference, html: string) {
  const bound = await artifactReferenceRevision(ctx, home, reference).catch(() => null)
  return bound ?? createHash("sha256").update(html).digest("hex")
}

/**
 * `assets/<name>[-<section>]-<identity12>.png`: one file per exact reference and source revision.
 * The readable name is normalized, so its digest carries the identity: the reference's scope, file
 * and exact section (`#checkout_success` and `#checkout-success` are different states of one page,
 * whose source revision covers the whole page) together with the full source revision.
 */
export function planAssetFile(reference: ArtifactReference, revision: string): string {
  const section = reference.section ? `-${safeName(reference.section)}` : ""
  const identity = createHash("sha256")
    .update(
      JSON.stringify({
        scope: reference.scope,
        file: reference.file,
        section: reference.section ?? null,
        revision,
      }),
    )
    .digest("hex")
  return `${ASSETS_DIR}/${safeName(reference.key.split("#")[0] ?? "")}${section}-${identity.slice(0, 12)}.png`
}

/** The largest picture read back to check it; Chrome's captures stay well under it. */
const PICTURE_MAX_BYTES = 25 * 1024 * 1024

type Existing = { state: "absent" } | { state: "valid" } | { state: "invalid"; reason: string }

/** A picture already at `path`: absent, a regular PNG that shows something, or why it is not. */
async function existingPicture(ctx: Ctx, path: string): Promise<Existing> {
  const entry = await ctx.fs.lstat?.(path)
  if (entry === null || entry === undefined) return { state: "absent" }
  if (entry.kind !== "file") return { state: "invalid", reason: "it is not a regular file" }
  try {
    const bytes = ctx.fs.readRegularFile
      ? await ctx.fs.readRegularFile(path, PICTURE_MAX_BYTES)
      : await ctx.fs.readBytes?.(path)
    if (bytes === undefined) return { state: "invalid", reason: "it cannot be read back" }
    const problem = pictureProblem(bytes)
    return problem === null ? { state: "valid" } : { state: "invalid", reason: problem }
  } catch (cause) {
    return { state: "invalid", reason: cause instanceof Error ? cause.message : String(cause) }
  }
}

/**
 * The picture of a reference's current source, when a valid one was captured; null otherwise. A
 * damaged or blank file of that name is never linked.
 */
export async function currentPlanAsset(
  ctx: Ctx,
  task: Pick<Task, "dir" | "repoRoot">,
  ref: string,
): Promise<{ file: string; title: string; state: string } | null> {
  const reference = parseArtifactReference(ref)
  if (reference === null) return null
  const home = homeOf(task)
  const source = await artifactReferenceSource(ctx, home, reference).catch(() => null)
  if (source === null) return null
  const file = planAssetFile(reference, await revisionOf(ctx, home, reference, source.html))
  if ((await existingPicture(ctx, join(task.dir, file))).state !== "valid") return null
  return {
    file,
    title: artifactMeta(source.html, reference.key).title,
    state: reference.section ? `#${reference.section}` : "default view",
  }
}

/**
 * What a Plan's approval binds of an artifact's picture: the sha256 of the bytes at its
 * revision-bound name, "none" when there is no regular file there. A picture swapped after approval
 * therefore no longer matches, while copying the same bytes into an export changes nothing.
 */
export async function planPictureDigest(
  ctx: Ctx,
  task: Pick<Task, "dir" | "repoRoot">,
  ref: string,
): Promise<string> {
  const reference = parseArtifactReference(ref)
  if (reference === null) return "unsupported"
  const home = homeOf(task)
  const source = await artifactReferenceSource(ctx, home, reference).catch(() => null)
  if (source === null) return "unavailable"
  const path = join(
    task.dir,
    planAssetFile(reference, await revisionOf(ctx, home, reference, source.html)),
  )
  if ((await ctx.fs.lstat?.(path))?.kind !== "file") return "none"
  try {
    const bytes = ctx.fs.readRegularFile
      ? await ctx.fs.readRegularFile(path, PICTURE_MAX_BYTES)
      : await ctx.fs.readBytes?.(path)
    return bytes === undefined ? "unreadable" : createHash("sha256").update(bytes).digest("hex")
  } catch {
    return "unreadable"
  }
}

/** The artifact a `ql:artifact` marker or an ```` ```artifact ```` fence names, as written. */
function picturedArtifact(token: Token): string | undefined {
  if (token.type === "html") return /<!--\s*ql:artifact\s+(\S+)\s*-->/.exec(token.raw.trim())?.[1]
  if (token.type !== "code") return undefined
  const code = token as Tokens.Code
  const lang = code.lang?.trim().split(/\s+/)[0]?.toLowerCase()
  if (lang !== "artifact") return undefined
  const first = code.text.trim().split(/\r?\n/)[0]?.trim() ?? ""
  return parseArtifactReference(first) === null ? undefined : first
}

/** The artifact references a Plan pictures (`ql:artifact` markers and ```` ```artifact ```` fences), once each, in order. */
export function planPictureRefs(plan: string): string[] {
  const markers = parseMarkers(plan).markers.filter((marker) => marker.name === "artifact")
  const named = [
    ...marked.lexer(plan).map(picturedArtifact),
    ...markers.map((marker) => marker.args[0]),
  ]
  const refs = named.map((ref) => ref?.trim()).filter((ref) => ref !== undefined && ref !== "")
  return [...new Set(refs as string[])]
}

export type CapturedAsset = {
  ref: string
  file?: string
  status: "kept" | "captured" | "failed"
  reason?: string
}

const reasonOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/** A file that stands where a picture goes, and is not one, stays as it is and is not linked. */
const notLinked = (asset: CapturedAsset, file: string, reason: string) => {
  Object.assign(asset, {
    status: "failed",
    reason: `${file} is kept as it is but not linked: ${reason}`,
  })
  delete asset.file
}

/** One reference: its picture already stands (kept, or refused), or the page to draw it. */
async function prepare(
  ctx: Ctx,
  task: Pick<Task, "dir" | "repoRoot">,
  ref: string,
): Promise<{ asset: CapturedAsset; job?: RenderJob }> {
  const reference = parseArtifactReference(ref)
  if (reference === null)
    return { asset: { ref, status: "failed", reason: "not a supported local artifact path" } }
  const home = homeOf(task)
  try {
    const source = await artifactReferenceSource(ctx, home, reference)
    const file = planAssetFile(reference, await revisionOf(ctx, home, reference, source.html))
    const asset: CapturedAsset = { ref, file, status: "kept" }
    const existing = await existingPicture(ctx, join(task.dir, file))
    if (existing.state === "invalid") notLinked(asset, file, existing.reason)
    if (existing.state !== "absent") return { asset }
    const meta = artifactMeta(source.html, reference.key)
    const section = reference.section !== undefined ? { section: reference.section } : {}
    return { asset, job: { html: source.html, width: meta.width ?? 1280, ...section } }
  } catch (cause) {
    return { asset: { ref, status: "failed", reason: reasonOf(cause) } }
  }
}

/** Write one drawn picture under its revision's name, never over a file already there. */
async function store(
  ctx: Ctx,
  task: Pick<Task, "dir">,
  asset: CapturedAsset,
  picture: Uint8Array | Error,
): Promise<void> {
  const file = asset.file ?? ""
  const problem = picture instanceof Error ? picture.message : pictureProblem(picture)
  if (problem !== null || picture instanceof Error) {
    Object.assign(asset, { status: "failed", reason: problem ?? "no picture" })
    delete asset.file
    return
  }
  try {
    const folder = join(task.dir, ASSETS_DIR)
    await ctx.fs.mkdir(folder)
    if ((await ctx.fs.lstat?.(folder))?.kind !== "directory")
      throw new Error("assets/ is not a plain folder")
    await writeFile(join(task.dir, file), picture, { flag: "wx", mode: 0o644 })
    asset.status = "captured"
  } catch (cause) {
    if ((cause as { code?: unknown } | null)?.code !== "EEXIST") {
      Object.assign(asset, { status: "failed", reason: reasonOf(cause) })
      delete asset.file
      return
    }
    // Another writer put a file there first: it is kept only if it is a valid picture.
    const existing = await existingPicture(ctx, join(task.dir, file))
    if (existing.state === "invalid") notLinked(asset, file, existing.reason)
  }
}

/**
 * Capture every artifact a Plan names that has no picture of its current source yet. A
 * Plan without artifacts and a computer without a browser change nothing; a picture
 * that is blank or damaged is not kept, and an invalid file already there is neither replaced nor
 * linked.
 */
export async function capturePlanAssets(
  ctx: Ctx,
  task: Pick<Task, "dir" | "repoRoot">,
  render: Renderer,
): Promise<CapturedAsset[]> {
  const planPath = join(task.dir, NAMES.plan)
  if (!(await ctx.fs.exists(planPath))) return []
  const prepared = []
  for (const ref of planPictureRefs(await ctx.fs.readFile(planPath)))
    prepared.push(await prepare(ctx, task, ref))
  const pending = prepared.filter((p) => p.job !== undefined)
  if (pending.length > 0) {
    let pictures: (Uint8Array | Error)[]
    try {
      pictures = await render(pending.map((p) => p.job as RenderJob))
    } catch (cause) {
      pictures = pending.map(() => new Error(reasonOf(cause)))
    }
    for (const [index, { asset }] of pending.entries())
      await store(
        ctx,
        task,
        asset,
        pictures[index] ?? new Error("the renderer returned no picture"),
      )
  }
  return prepared.map((p) => p.asset)
}
