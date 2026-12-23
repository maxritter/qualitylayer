import { randomUUID } from "node:crypto"
import { dirname, join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { reactRuntime } from "../../server/react-runtime.ts"
import { withoutNotice } from "../../workflow/notice.ts"
import { readApprovedPlan } from "../gate/approved-plan.ts"
import { planPictureRefs } from "../plan-assets.ts"
import { arrange, line, placement, validateLayout } from "./canvas-layout.ts"
import { canvasIndex, changeCanvasStyle, changeCanvasText } from "./canvas-source.ts"
import {
  type CanvasStep,
  type Direction,
  moveStep,
  nextStep,
  recordStep,
  type SavedCanvas,
  type SavedVariation,
} from "./canvas-steps.ts"
import type { CanvasDocument } from "./canvas-types.ts"
import { folderArtifactOf, isFrozenSelection } from "./format.ts"
import { LASTING_FIXED } from "./lasting-home.ts"
import { packArtifactPage } from "./pack.ts"
import { parseArtifactReference } from "./reference.ts"
import { type ArtifactHome, artifactFolder } from "./store.ts"
import {
  type ArtifactSource,
  artifactAnchor,
  boundedRead,
  checkedPath,
  failure,
  readArtifactSource,
  safeArtifactPath,
  sourceRevision,
} from "./workspace.ts"
import { ensureProjectRegistered, storedRoot, workspaceFolder } from "./workspace-adopt.ts"
import { artifactHistory, resolveRestoredHtml } from "./workspace-history.ts"
import { runLockedMutation } from "./workspace-mutate.ts"

function literalValue(text: unknown) {
  if (typeof text !== "string" || text.length > 500 || !text.trim() || text.includes("\0"))
    throw Error("Choose literal text up to 500 characters.")
  return text
}

async function packVariation(dir: string, page: string, html: string) {
  const packed = await packArtifactPage(dir, page, reactRuntime, () => withoutNotice(html))
  if (!packed.ok) throw Error(packed.error.message)
  if (packed.data.omissions.length)
    throw Error("Resolve missing page assets before creating this variation.")
  return packed.data.html
}
type Saved = SavedCanvas
const limit = 16 * 1024 * 1024
function fresh({ meta }: ArtifactSource): Saved {
  return {
    version: 1,
    revision: "0",
    past: [],
    future: [],
    variations: [],
    layout: {
      pages: ["Explore"],
      links: [],
      frames: [
        {
          id: "main",
          name: meta.title.slice(0, 90) || "Design",
          page: "Explore",
          source: "original",
          x: 0,
          y: 0,
          width: meta.width ?? 1280,
          height: 800,
          theme: "light",
          followsTheme: true,
        },
      ],
    },
  }
}
async function load(ctx: Ctx, path: string, source: ArtifactSource) {
  if (!(await ctx.fs.exists(path))) return fresh(source)
  if (!ctx.fs.readRegularFile) throw Error("Cannot verify workspace data.")
  const saved = JSON.parse(
    new TextDecoder().decode(await ctx.fs.readRegularFile(path, limit)),
  ) as Saved
  if (
    saved?.version !== 1 ||
    !Array.isArray(saved.variations) ||
    !Array.isArray(saved.past) ||
    !Array.isArray(saved.future)
  )
    throw Error("This workspace needs a newer version of QualityLayer.")
  validateLayout(saved.layout)
  for (const v of saved.variations)
    if (typeof v.html !== "string" || sourceRevision(v.html) !== v.revision)
      throw Error("A variation changed outside this workspace. Reopen the original.")
  return saved
}
function snapshot(s: Saved, source: ArtifactSource): CanvasDocument {
  const { version, revision, variations, layout } = s
  return {
    version,
    revision,
    ...layout,
    variations: variations.map(({ previous, next, ...v }) => ({
      ...v,
      canUndo: !!previous?.length,
      canRedo: !!next?.length,
      screens: canvasIndex(v.html).screens,
    })),
    sourceRevision: source.revision,
    screens: canvasIndex(source.html).screens,
    canUndo: nextStep(s, source.revision, "undo") !== undefined,
    canRedo: nextStep(s, source.revision, "redo") !== undefined,
  }
}

function checkedSource(s: Saved, source: ArtifactSource, id: unknown, expected: unknown) {
  const f = placement(s.layout, id)
  const current = f.source === "original" ? source : s.variations.find((v) => v.id === f.source)
  if (!current || expected !== current.revision)
    throw Error("The design changed. Reopen it before editing.")
  return current
}
function layoutChange(s: Saved, source: ArtifactSource, op: Record<string, unknown>) {
  if (op.expected !== s.revision)
    throw Error("The layout changed. Reopen the canvas to see the latest views.")
  if (op.kind === "undo" || op.kind === "redo") {
    const undo = op.kind === "undo"
    moveStep(s, op.kind, (step) => step.on === "layout")
    const previous = (undo ? s.past : s.future).pop()
    if (!previous) throw Error("There are no more layout changes in that direction.")
    ;(undo ? s.future : s.past).push(s.layout)
    s.layout = previous
  } else {
    s.past.push(structuredClone(s.layout))
    s.past = s.past.slice(-30)
    s.future = []
    recordStep(s, { on: "layout" })
    let forkId: string | undefined
    if (op.kind === "fork") {
      const current = checkedSource(s, source, op.from, op.sourceRevision)
      forkId = randomUUID()
      s.variations.push({
        id: forkId,
        html: current.html,
        revision: current.revision,
        basedOn: current.revision,
      })
    }
    arrange(s.layout, op, forkId)
  }
  validateLayout(s.layout)
  const refs = new Set(
    [s.layout, ...s.past, ...s.future].flatMap((l) => l.frames.map((f) => f.source)),
  )
  s.variations = s.variations.filter((v) => refs.has(v.id))
  s.revision = randomUUID()
}
/**
 * The file an agent edits a variation in: a copy beside the canvas, in the folder Git does not see.
 * `save` takes it into the canvas; until then the canvas keeps the design it has.
 */
const variationCopy = (home: ArtifactHome, id: string) =>
  join(artifactFolder(home), ".ql-variations", `${id}.html`)

/** The path of a variation's own copy, written when it is not there yet; undefined for another source. */
export async function variationFile(
  ctx: Ctx,
  home: ArtifactHome,
  variation: { id: string; html: string } | undefined,
): Promise<string | undefined> {
  if (!variation) return undefined
  const path = variationCopy(home, variation.id)
  await safeArtifactPath(ctx, artifactAnchor(home), path)
  if (!(await ctx.fs.exists(path))) {
    await ctx.fs.mkdir(dirname(path))
    await ctx.fs.atomicWrite(path, variation.html)
  }
  return path
}

async function savedCopy(ctx: Ctx, home: ArtifactHome, variation: SavedVariation) {
  const path = variationCopy(home, variation.id)
  await safeArtifactPath(ctx, artifactAnchor(home), path)
  const html = (await ctx.fs.exists(path)) ? await boundedRead(ctx, path) : variation.html
  if (html === variation.html)
    throw Error(`Nothing changed in ${path}. Edit that file, then save it again.`)
  if (!/<html\b/i.test(html)) throw Error("A variation must stay a complete HTML page.")
  return html
}

/** Write the workspace; a copy follows its variation when a text changed here, and goes with it. */
async function writeCanvas({ ctx, home, path }: Opened, before: Map<string, string>, saved: Saved) {
  await ctx.fs.atomicWrite(path, serialized(saved))
  for (const [id, revision] of before) {
    const now = saved.variations.find((v) => v.id === id)
    const copy = variationCopy(home, id)
    if (now?.revision === revision || !(await ctx.fs.exists(copy))) continue
    await safeArtifactPath(ctx, artifactAnchor(home), copy)
    if (now) await ctx.fs.atomicWrite(copy, now.html)
    else await ctx.fs.remove(copy)
  }
}
const revisionsOf = (saved: Saved) => new Map(saved.variations.map((v) => [v.id, v.revision]))

function revise(v: SavedVariation, kind: unknown, html?: string) {
  v.previous ??= []
  v.next ??= []
  const [from, to] = kind === "undoEdit" ? [v.previous, v.next] : [v.next, v.previous]
  const next = html ?? from.pop()
  if (next === undefined) throw Error("No earlier change to restore.")
  if (html !== undefined) from.length = 0
  to.push(v.html)
  while (to.length > 20 || to.reduce((n, h) => n + Buffer.byteLength(h), 0) > 4_000_000) to.shift()
  v.html = next
  v.revision = sourceRevision(next)
}

export type CanvasAuthorization = (input: {
  canvas: CanvasDocument
  operation: Record<string, unknown>
}) => Promise<void | ((saved: CanvasDocument) => void)>
async function requireEditable(ctx: Ctx, home: ArtifactHome, file: string) {
  const approved = home.scope === "task" ? await readApprovedPlan(ctx, home) : null
  if (
    isFrozenSelection(file) ||
    (approved &&
      planPictureRefs(approved).some((ref) => parseArtifactReference(ref)?.file === file))
  )
    throw Error("This design is fixed in the Plan. Create a variation and propose an amendment.")
}
/** An earlier text of this file from its revision history; undefined when it is not kept. */
async function keptText(ctx: Ctx, home: ArtifactHome, file: string, revision: string) {
  const history = await artifactHistory(ctx, home, file)
  const match = history.ok && history.data.revisions.find((v) => v.revision === revision)
  if (!match) return undefined
  const restored = await resolveRestoredHtml(ctx, home, file, match.id)
  return restored.ok && sourceRevision(restored.data) === revision ? restored.data : undefined
}
type Opened = { ctx: Ctx; home: ArtifactHome; file: string; path: string }
function serialized(saved: Saved) {
  const data = JSON.stringify(saved)
  if (Buffer.byteLength(data) > limit)
    throw Error("This workspace is full. Save a separate draft before adding another view.")
  return data
}
/** Write the original's text and the workspace that remembers it as the last change. */
async function writeOriginal(
  { ctx, home, file, path }: Opened,
  saved: Saved,
  source: ArtifactSource,
  html: string,
): Promise<Result<ArtifactSource>> {
  await requireEditable(ctx, home, file)
  if (storedRoot(file))
    throw Error("Save this legacy design through Source and history before editing on the canvas.")
  if (home.scope === "project") await ensureProjectRegistered(ctx, home)
  const data = serialized(saved)
  const updated = await runLockedMutation(ctx, home, file, await checkedPath(ctx, home, file), {
    action: "write",
    expected: source.revision,
    html,
  })
  if (!updated.ok) return updated
  await ctx.fs.atomicWrite(path, data)
  return ok({ ...source, html, revision: updated.data.revision })
}
/** The person's Undo or Redo: reverse the last change, whether it was the layout or a text. */
async function stepOnce(
  at: Opened,
  saved: Saved,
  source: ArtifactSource,
  op: Record<string, unknown>,
  direction: Direction,
): Promise<Result<ArtifactSource>> {
  if (op.expected !== saved.revision)
    throw Error("The layout changed. Reopen the canvas to see the latest views.")
  const before = revisionsOf(saved)
  const step = nextStep(saved, source.revision, direction)
  if (!step) throw Error(`There is nothing to ${direction}.`)
  if (step.on === "layout") {
    layoutChange(saved, source, { ...op, kind: direction })
  } else {
    moveStep(saved, direction, (each) => each === step)
    if (step.on === "original") return restoreOriginal(at, saved, source, step, direction)
    const variation = saved.variations.find((v) => v.id === step.id)
    if (variation) revise(variation, `${direction}Edit`)
  }
  await writeCanvas(at, before, saved)
  return ok(source)
}
async function restoreOriginal(
  at: Opened,
  saved: Saved,
  source: ArtifactSource,
  step: Extract<CanvasStep, { on: "original" }>,
  direction: Direction,
) {
  const wanted = direction === "undo" ? step.from : step.to
  const html = await keptText(at.ctx, at.home, at.file, wanted)
  if (html === undefined)
    throw Error("That version is no longer kept. Source and history lists the ones that are.")
  return writeOriginal(at, saved, source, html)
}
async function apply(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  path: string,
  action: unknown,
  authorize?: CanvasAuthorization,
): Promise<Result<CanvasDocument>> {
  const loaded = await readArtifactSource(ctx, home, file)
  if (!loaded.ok) return loaded
  const source = loaded.data
  const saved = await load(ctx, path, source)
  const before = revisionsOf(saved)
  if (action === undefined) return ok(snapshot(saved, source))
  if (!action || typeof action !== "object" || Array.isArray(action))
    throw Error("Select a canvas action.")
  const op = action as Record<string, unknown>
  const finish = await authorize?.({ canvas: snapshot(saved, source), operation: op })
  const completed = (doc: CanvasDocument) => {
    finish?.(doc)
    return ok(doc)
  }
  if (op.kind === "undoLast" || op.kind === "redoLast") {
    const direction = op.kind === "undoLast" ? "undo" : "redo"
    const stepped = await stepOnce({ ctx, home, file, path }, saved, source, op, direction)
    return stepped.ok ? completed(snapshot(saved, stepped.data)) : stepped
  }
  if (op.kind === "adopt") {
    const chosen = checkedSource(saved, source, op.frame, op.sourceRevision)
    if (!("basedOn" in chosen)) throw Error("This view is the page already. Choose a variation.")
    if (chosen.revision === source.revision) throw Error("The page is this version already.")
    recordStep(saved, { on: "original", from: source.revision, to: chosen.revision })
    const adopted = await writeOriginal({ ctx, home, file, path }, saved, source, chosen.html)
    return adopted.ok ? completed(snapshot(saved, adopted.data)) : adopted
  }
  if (op.kind === "recover") {
    const frame = placement(saved.layout, op.frame)
    const current = checkedSource(saved, source, frame.id, op.sourceRevision)
    const revision = line(op.revision)
    let base: string | undefined
    if (revision === current.revision) base = current.html
    else if ("basedOn" in current)
      base = [...(current.previous ?? []), ...(current.next ?? [])].find(
        (html) => sourceRevision(html) === revision,
      )
    else {
      base = await keptText(ctx, home, file, revision)
    }
    if (!base)
      throw Error("The earlier revision is unavailable. Copy your text and choose a new target.")
    const html = changeCanvasText(base, line(op.element), literalValue(op.text))
    layoutChange(saved, source, { ...op, kind: "fork", from: frame.id })
    const fork = saved.variations.at(-1)
    if (!fork) throw Error("Could not save your variation.")
    fork.basedOn = revision
    fork.html = base
    revise(fork, "edit", html)
  } else if (op.kind === "undoEdit" || op.kind === "redoEdit") {
    const current = checkedSource(saved, source, op.frame, op.sourceRevision)
    if (!("basedOn" in current)) throw Error("Use Source and history to restore the original.")
    const id = current.id
    moveStep(
      saved,
      op.kind === "undoEdit" ? "undo" : "redo",
      (step) => step.on === "variation" && step.id === id,
    )
    revise(current, op.kind)
  } else if (op.kind === "save") {
    const current = checkedSource(saved, source, op.frame, op.sourceRevision)
    if (!("basedOn" in current))
      throw Error("This view is the page itself: edit its source file, then artifact show it.")
    const html = await savedCopy(ctx, home, current)
    recordStep(saved, { on: "variation", id: current.id })
    revise(current, op.kind, html)
  } else if (op.kind === "edit" || op.kind === "style") {
    const current = checkedSource(saved, source, op.frame, op.sourceRevision)
    const html =
      op.kind === "style"
        ? changeCanvasStyle(current.html, line(op.element), line(op.property), line(op.value))
        : changeCanvasText(current.html, line(op.element), literalValue(op.text))
    if (current === source) {
      recordStep(saved, { on: "original", from: source.revision, to: sourceRevision(html) })
      const updated = await writeOriginal({ ctx, home, file, path }, saved, source, html)
      return updated.ok ? completed(snapshot(saved, updated.data)) : updated
    }
    if ("basedOn" in current) {
      recordStep(saved, { on: "variation", id: current.id })
      revise(current, op.kind, html)
    }
  } else {
    if (op.kind === "link" && placement(saved.layout, op.frame).source === "original")
      await requireEditable(ctx, home, file)
    layoutChange(saved, source, op)
  }
  if (op.kind === "recover" || op.kind === "fork") {
    const origin = placement(saved.layout, op.kind === "fork" ? op.from : op.frame)
    if (op.kind === "fork" && op.reference !== undefined) {
      const reference = placement(saved.layout, op.reference)
      const created = saved.layout.frames.at(-1)
      if (!created || !reference.image || !reference.note)
        throw Error("Choose an existing reference image.")
      created.reference = reference.id
    }
    const folder = folderArtifactOf(file)
    if (folder && origin.source === "original") {
      const fork = saved.variations.at(-1)
      if (!fork) throw Error("Select the original design again.")
      const dir = dirname(await checkedPath(ctx, home, file))
      const packed = await packVariation(dir, folder.page, fork.html)
      if (fork.previous?.length) {
        const previous = await packVariation(dir, folder.page, fork.previous[0] ?? "")
        fork.previous = [previous]
      }
      const again = await readArtifactSource(ctx, home, file)
      if (!again.ok || again.data.revision !== source.revision)
        throw Error("The page changed while preparing this variation. Reopen the canvas.")
      fork.html = packed
      fork.revision = sourceRevision(packed)
    }
  }
  await writeCanvas({ ctx, home, file, path }, before, saved)
  return completed(snapshot(saved, source))
}
export async function runCanvas(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  action?: unknown,
  authorize?: CanvasAuthorization,
): Promise<Result<CanvasDocument>> {
  try {
    const folder = artifactFolder(home)
    const path = join(folder, `.ql-canvas-${sourceRevision(file)}.json`)
    const anchor = artifactAnchor(home)
    await safeArtifactPath(ctx, anchor, path)
    if (action === undefined) return await apply(ctx, home, file, path, action)
    if (home.scope === "project" && home.lasting?.fixed) throw Error(LASTING_FIXED)
    await workspaceFolder(ctx, home)
    const lock = join(folder, ".workspace-lock")
    await safeArtifactPath(ctx, anchor, lock)
    return await ctx.fs.withLock(lock, async () => {
      await safeArtifactPath(ctx, anchor, path)
      return apply(ctx, home, file, path, action, authorize)
    })
  } catch (cause) {
    return failure(cause)
  }
}
