import { join } from "node:path"
import { runCanvas } from "../core/artifact/canvas.ts"
import type { CanvasDocument, Placement } from "../core/artifact/canvas-types.ts"
import { stateName } from "../core/artifact/states.ts"
import type { ArtifactHome } from "../core/artifact/store.ts"
import {
  mutateArtifact,
  readArtifactSource,
  sourceRevision,
  workspaceFile,
} from "../core/artifact/workspace.ts"
import { productRead, productSearch } from "../core/product/knowledge.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { designKit, retainBundle, selectedTransitions } from "./canvas-bundle.ts"
import { canvasPicture } from "./canvas-picture.ts"
import { escapeHtml } from "./export-files-validate.ts"

type Selection = {
  name: string
  page?: string
  bundle?: string
  kitRevision?: string
  fixture?: string
  transitions?: ReturnType<typeof selectedTransitions>
  frame: string
  revision: string
  width: number
  state?: string
  section?: string
  theme: "dark" | "light"
  source: string
}
type Evidence = { source?: string; ref: string; title: string; text: string; role: string }
type Capture = { image: string; digest: string; packedRevision: string }
const bad = (message: string) => err({ code: "bad_args", message })

export function freezeSelection(proof: Selection, capture: Capture, evidence: Evidence[]) {
  const receipt = {
    ...proof,
    packedRevision: capture.packedRevision,
    picture: capture.digest,
    evidence: evidence.map((e) => ({ ...e, digest: sourceRevision(e.text) })),
  }
  const title = escapeHtml(proof.name)
  const section = escapeHtml(proof.section || "selection")
  const html = `<!doctype html><html lang="en"><head><title>${title}</title><meta name="viewport" content="width=${proof.width}"><meta name="ql:selection" content="${escapeHtml(JSON.stringify(receipt))}"><style>body{margin:0;font:16px/1.5 system-ui;color:#222;background:white}img{display:block;width:100%;height:auto}article{padding:18px 24px;overflow-wrap:anywhere}p{white-space:pre-wrap}</style></head><body><main id="${section}" data-screen-label="${title}"><img alt="${title}" src="${capture.image}">${evidence.map((e) => `<article><b>${escapeHtml(e.title)}</b> · ${escapeHtml(e.role)}${e.source ? ` · ${escapeHtml(e.source)}` : ""}<p>${escapeHtml(e.text)}</p></article>`).join("")}</main></body></html>`
  return { name: `selection-${sourceRevision(html).slice(0, 20)}`, html }
}

function projectOf(home: ArtifactHome, id: string) {
  const root = home.root
  if (!root) throw Error("Open this product from its project checkout.")
  return {
    id: home.scope === "task" ? (id.split("~")[0] ?? id) : home.repoId,
    root,
    commonDir: join(root, ".git"),
  }
}

export function searchCanvasEvidence(
  ctx: Ctx,
  home: ArtifactHome,
  id: string,
  input: URLSearchParams,
) {
  return productSearch(ctx, projectOf(home, id), {
    query: input.get("query") ?? "",
    relatedTo: input.get("related") || undefined,
    limit: 10,
  })
}

/** The frame as the person sees it: a view that names no state or theme shows the viewer's. */
function shownFrame(frame: Placement, input: Record<string, unknown>): Placement {
  const { state, theme } = input
  const follows = !frame.state && !frame.section && typeof state === "string" && state !== ""
  return {
    ...frame,
    ...(follows ? { state: stateName(state) } : {}),
    ...(frame.followsTheme && (theme === "dark" || theme === "light") ? { theme } : {}),
  }
}

/** Only an explicit copy of selected evidence enters a Plan handoff. No approval or gate write. */
export async function keepSelection(
  ctx: Ctx,
  home: ArtifactHome,
  id: string,
  file: string,
  input: Record<string, unknown>,
) {
  const request = await readSelectionRequest(ctx, home, file, input)
  if (!request.ok) return request
  const { doc, frame, revision, refs } = request.data
  const { width, theme, source, state, section } = shownFrame(frame, input)
  const selection = {
    name: state || section || frame.name,
    frame: frame.id,
    width,
    theme,
    source,
    state,
    section,
    revision,
  }
  const kit = await designKit(ctx, home.root)
  const capture = await canvasPicture(
    ctx,
    { home, id, file },
    new URLSearchParams({
      width: String(width),
      theme,
      source,
      state: state ?? "",
      section: section ?? "",
      revision,
    }),
    { full: true },
  )
  if (!capture.ok) return capture
  const evidence = await readEvidence(ctx, projectOf(home, id), refs)
  if (!evidence.ok) return evidence
  const held = await heldStill(ctx, home, file, {
    doc,
    expected: input.expected,
    frame,
    revision,
    kit,
    packedHtml: capture.data.packedHtml,
  })
  if (!held.ok) return held
  const { transitions, packedHtml } = held.data
  const bundle = await retainBundle(ctx, home, packedHtml, kit, transitions)
  const proof = freezeSelection(
    {
      ...selection,
      page: file,
      bundle,
      kitRevision: kit.revision,
      fixture: sourceRevision(JSON.stringify([file, revision, section, state, theme, width])),
      transitions,
    },
    capture.data,
    evidence.data,
  )
  return saveSelection(ctx, home, proof)
}

type Pin = { ref: string; revision: string; query: string }

function validPin(pin: unknown): pin is Pin {
  if (!pin || typeof pin !== "object") return false
  const { ref, revision, query } = pin as Record<string, unknown>
  const validRef = typeof ref === "string" && ref.length <= 512
  return (
    validRef && typeof revision === "string" && typeof query === "string" && query.length <= 500
  )
}

/** Up to eight pinned Product references, or null when any is malformed. */
function evidencePins(value: unknown): Pin[] | null {
  const refs = value ?? []
  return Array.isArray(refs) && refs.length <= 8 && refs.every(validPin) ? refs : null
}

/** The chosen frame at its current revision, with the pinned references, before any capture. */
async function readSelectionRequest(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  input: Record<string, unknown>,
) {
  const doc = await runCanvas(ctx, home, file)
  if (!doc.ok) return doc
  const frame = doc.data.frames.find((f) => f.id === input.frame)
  if (!frame || frame.note || input.expected !== doc.data.revision)
    return bad("The view changed. Choose a design again.")
  const revision =
    frame.source === "original"
      ? doc.data.sourceRevision
      : doc.data.variations.find((v) => v.id === frame.source)?.revision
  if (!revision || revision !== input.revision)
    return bad("Refresh the design before including it in a Plan.")
  const refs = evidencePins(input.evidence)
  if (!refs) return bad("Choose up to eight Product references.")
  return ok({ doc: doc.data, frame, revision, refs })
}

async function readEvidence(
  ctx: Ctx,
  project: ReturnType<typeof projectOf>,
  refs: Pin[],
): Promise<Result<Evidence[]>> {
  const evidence: Evidence[] = []
  for (const { ref, revision, query } of refs) {
    if (evidence.some((e) => e.ref === ref)) continue
    const record = await productRead(ctx, project, { ref, excerptQuery: query })
    if (!record.ok) return record
    const hit = record.data.record
    if (hit.revision !== revision)
      return bad("Product changed. Review the excerpt again before including it.")
    evidence.push({
      ref,
      source: record.data.source.label,
      title: hit.title,
      role: hit.kind,
      text: hit.matchedText,
    })
  }
  return ok(evidence)
}

/** The selected path once the design, its kit and its links held still through the capture. */
async function heldStill(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  before: {
    doc: CanvasDocument
    expected: unknown
    frame: Placement
    revision: string
    kit: Awaited<ReturnType<typeof designKit>>
    packedHtml: string | undefined
  },
) {
  const { doc, frame, revision, packedHtml } = before
  const after = await runCanvas(ctx, home, file)
  if (!after.ok) return after
  const sameVariation =
    frame.source === "original" ||
    after.data.variations.some((v) => v.id === frame.source && v.revision === revision)
  if (
    after.data.revision !== before.expected ||
    after.data.sourceRevision !== doc.sourceRevision ||
    !sameVariation
  )
    return bad("The design changed during capture. Review the current selection.")
  if (!packedHtml || (await designKit(ctx, home.root)).revision !== before.kit.revision)
    return bad("The project design changed. Review it before including this selection.")
  const transitions = selectedTransitions(doc, frame)
  if (JSON.stringify(transitions) !== JSON.stringify(selectedTransitions(after.data, frame)))
    return bad("The linked design changed during capture. Review the current path.")
  return ok({ transitions, packedHtml })
}

async function saveSelection(
  ctx: Ctx,
  home: ArtifactHome,
  proof: ReturnType<typeof freezeSelection>,
) {
  const target = workspaceFile(home, proof.name)
  if (!target) return bad("Choose an artifact destination.")
  const existing = await readArtifactSource(ctx, home, target)
  if (!existing.ok) {
    const written = await mutateArtifact(ctx, home, target, {
      action: "write",
      expected: "0",
      html: proof.html,
    })
    if (!written.ok) return written
  } else if (existing.data.html !== proof.html)
    return bad("The saved selection differs. Reopen it before sharing.")
  return ok({
    file: target,
    name: proof.name,
    revision: sourceRevision(proof.html),
    marker: home.scope === "task" ? `<!-- ql:artifact ${target} -->\n<!-- /ql:artifact -->` : null,
  })
}
