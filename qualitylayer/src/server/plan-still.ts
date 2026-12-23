import { basename, join } from "node:path"
import { artifactMeta } from "../core/artifact/format.ts"
import { parseArtifactReference } from "../core/artifact/reference.ts"
import { artifactReferenceSource } from "../core/artifact/reference-source.ts"
import { sourceRevision } from "../core/artifact/workspace.ts"
import { readApprovedPlan } from "../core/gate/approved-plan.ts"
import { currentPlanAsset, planPictureRefs } from "../core/plan-assets.ts"
import { pictureProblem } from "../core/plan-export-picture.ts"
import { type Task, taskDocPath } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { locate } from "./api.ts"
import { validBundle } from "./canvas-bundle.ts"
import { captureSlot } from "./canvas-picture.ts"
import { findChrome, renderArtifacts } from "./render.ts"

const MAX_PNG_BYTES = 25 * 1024 * 1024
type Evidence = { ref: string; title: string; text: string; role: string; source?: string }
const missing = () => new Response(null, { status: 404 })
const noPicture = () =>
  new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } })
const png = (bytes: Uint8Array) =>
  new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": "image/png",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  })

async function retainedPlan(ctx: Ctx, task: Task) {
  const approved = task.stage === "plan" ? null : await readApprovedPlan(ctx, task)
  return approved ?? (await ctx.fs.readFile(taskDocPath(task, "plan")))
}

const htmlEntities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"' }

const EVIDENCE_TEXT = ["ref", "title", "text", "role"]

function frozenEvidence(data: unknown): Evidence[] | null {
  if (!Array.isArray(data) || data.length > 8) return null
  const rows: Evidence[] = []
  for (const row of data) {
    const texts = !!row && EVIDENCE_TEXT.every((key) => typeof row[key] === "string")
    if (!texts || row.digest !== sourceRevision(row.text)) return null
    rows.push({
      ref: row.ref,
      title: row.title,
      text: row.text,
      role: row.role,
      ...(typeof row.source === "string" ? { source: row.source } : {}),
    })
  }
  return rows
}

type Reference = NonNullable<ReturnType<typeof parseArtifactReference>>
type Draw = { theme: "light" | "dark"; signal: AbortSignal }

const SELECTION_FILE = /^selection-[a-f0-9]{20}\.html$/

/** A task's selection page whose name still matches its content, with the section it names. */
async function readSelection(ctx: Ctx, task: Task, ref: string) {
  const reference = parseArtifactReference(ref)
  if (reference?.scope !== "task" || !SELECTION_FILE.test(basename(reference.file))) return null
  const { html } = await artifactReferenceSource(
    ctx,
    { taskDir: task.dir, repoRoot: task.repoRoot },
    reference,
    { pack: false },
  )
  return basename(reference.file) === `selection-${sourceRevision(html).slice(0, 20)}.html`
    ? { html, section: reference.section }
    : null
}

/** The still's base64 PNG when the page shows the section the reference names. */
function selectionImage({ html, section }: { html: string; section?: string }) {
  const shown =
    /<main id="([A-Za-z][A-Za-z0-9_-]{0,159})" data-screen-label="[^"]*"><img alt="[^"]*" src="data:image\/png;base64,([A-Za-z0-9+/=]+)"/.exec(
      html,
    )
  if (!shown?.[2] || (section && section !== shown[1])) return null
  return shown[2]
}

function selectionMeta(html: string) {
  const encoded = /<meta name="ql:selection" content="([^"]+)">/.exec(html)?.[1]
  if (!encoded) return null
  return JSON.parse(
    encoded.replace(/&(amp|lt|gt|quot);/g, (entity, name) => htmlEntities[name] ?? entity),
  )
}

async function frozenPicture(ctx: Ctx, task: Task, ref: string) {
  const selection = await readSelection(ctx, task, ref)
  const image = selection ? selectionImage(selection) : null
  if (!selection || !image) return null
  const meta = selectionMeta(selection.html)
  if (meta?.bundle && !(await validBundle(ctx, task.runtimeDir, meta))) return null
  const evidence = frozenEvidence(meta?.evidence)
  if (!evidence || meta?.picture !== sourceRevision(image)) return null
  const bytes = Buffer.from(image, "base64")
  return bytes.length <= MAX_PNG_BYTES && pictureProblem(bytes) === null
    ? { bytes, evidence }
    : null
}

/** The Plan's own reference for the picture asked for, in the task the id names. */
async function planPicture(ctx: Ctx, id: string, reference: Reference) {
  const found = await locate(ctx, id)
  if (!found.ok) return null
  const { task } = found.data
  const plan = await retainedPlan(ctx, task)
  const ref = planPictureRefs(plan).find((candidate) => {
    const checked = parseArtifactReference(candidate)
    return checked?.file === reference.file && checked.section === reference.section
  })
  return ref ? { task, ref } : null
}

async function frozenStill(ctx: Ctx, task: Task, ref: string, evidenceOnly: boolean) {
  const frozen = await frozenPicture(ctx, task, ref)
  if (!frozen) return missing()
  return evidenceOnly
    ? Response.json(
        { ok: true, evidence: frozen.evidence },
        { headers: { "cache-control": "private, no-store" } },
      )
    : png(frozen.bytes)
}

async function drawStill(ctx: Ctx, task: Task, reference: Reference, chrome: string, draw: Draw) {
  const home = { taskDir: task.dir, repoRoot: task.repoRoot }
  const { html } = await artifactReferenceSource(ctx, home, reference)
  const width = artifactMeta(html, reference.key).width ?? 1280
  const [image] = await renderArtifacts(
    chrome,
    [
      {
        html,
        spec: {
          width,
          theme: draw.theme,
          section: reference.section,
          requireVisibleContent: true,
          refuseClipped: true,
        },
      },
    ],
    { maxPixels: 24000000, maxBytes: 7200000, timeoutMs: 8500 },
  )
  if (!image || image instanceof Error || pictureProblem(image)) return noPicture()
  if ((await artifactReferenceSource(ctx, home, reference)).html !== html) return noPicture()
  return png(image)
}

/** The kept picture, or one drawn while the task is still in Plan. */
async function currentStill(
  ctx: Ctx,
  { task, ref }: { task: Task; ref: string },
  reference: Reference,
  draw: Draw | undefined,
) {
  const picture = await currentPlanAsset(ctx, task, ref)
  if (picture && ctx.fs.readRegularFile) {
    const bytes = await ctx.fs.readRegularFile(join(task.dir, picture.file), MAX_PNG_BYTES)
    if (pictureProblem(bytes) === null) return png(bytes)
  }
  if (!draw || task.stage !== "plan") return noPicture()
  const chrome = findChrome((key) => ctx.env.get(key))
  if (!chrome) return noPicture()
  try {
    return await captureSlot(() => drawStill(ctx, task, reference, chrome, draw), draw.signal)
  } catch {
    return noPicture()
  }
}

/** A Plan exposes only its selected pictures. The App can use the existing preview when none exists. */
export async function planStill(
  ctx: Ctx,
  id: string,
  value: string,
  evidenceOnly = false,
  draw?: Draw,
): Promise<Response> {
  const reference = parseArtifactReference(value)
  if (!reference) return missing()
  try {
    const found = await planPicture(ctx, id, reference)
    if (!found) return missing()
    if (evidenceOnly || SELECTION_FILE.test(basename(reference.file)))
      return await frozenStill(ctx, found.task, found.ref, evidenceOnly)
    return await currentStill(ctx, found, reference, draw)
  } catch {
    return missing()
  }
}
