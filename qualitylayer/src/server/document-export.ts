// A task's Plan or Review exported by command: the page the agent drew for it, or its document. The App
// prepares the document in the person's browser; here the same script does it on a page of its own in a
// headless one, handed what it would load.

import { join } from "node:path"
import { marked } from "marked"
import { artifactMeta } from "../core/artifact/format.ts"
import { type ArtifactReference, parseArtifactReference } from "../core/artifact/reference.ts"
import { artifactReferenceSource } from "../core/artifact/reference-source.ts"
import { classicMermaid } from "../core/diagram-drawing-page.ts"
import { extractFences } from "../core/docs/fence-scanner.ts"
import { parseMarkers } from "../core/docs/markers.ts"
import { evidenceName, folderDoc } from "../core/docs/names.ts"
import { DOCUMENT_RESULT, type DocumentJob } from "../core/export/document-job.ts"
import { artifactExportInput, documentTitle, recordedDecision } from "../core/export/prepare.ts"
import type { ExportFormat, ExportInput } from "../core/export/types.ts"
import { filledStopPage } from "../core/stop/fill.ts"
import { finalStop, planStop } from "../core/stop/stops.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { evidenceContent } from "./api-docs.ts"
import { currentTaskGate } from "./api-summary-helpers.ts"
import { exportFile } from "./export-files.ts"
import { appFontFace } from "./page-font.ts"
import { findChrome, NO_CHROME, renderArtifacts } from "./render.ts"

const bad = (message: string) => err({ code: "bad_args", message })

/** Every design the document shows, once each. */
function designsOf(markdown: string): ArtifactReference[] {
  const named = [
    ...parseMarkers(markdown)
      .markers.filter((marker) => marker.name === "artifact")
      .map((marker) => marker.args[0] ?? ""),
    ...extractFences(markdown)
      .filter((fence) => fence.kind === "artifact")
      .map((fence) => fence.body.trim()),
  ]
  const found = named.flatMap((name) => parseArtifactReference(name) ?? [])
  return [...new Map(found.map((each) => [`${each.file}#${each.section ?? ""}`, each])).values()]
}

/** Drawn one after another, as the App's export draws them; one that fails is left out and named there. */
async function drawDesigns(ctx: Ctx, task: Task, markdown: string) {
  const drawn: Record<string, string> = {}
  for (const reference of designsOf(markdown)) {
    const home = { taskDir: task.dir, repoRoot: task.repoRoot }
    const source = await artifactReferenceSource(ctx, home, reference).catch(() => null)
    if (source === null) continue
    const { section } = reference
    const width = artifactMeta(source.html).width ?? 1280
    const page = { title: "Design", html: source.html, width, ...(section ? { section } : {}) }
    const picture = await exportFile(ctx, {
      format: "png",
      title: "Design",
      name: "design",
      pages: [page],
    })
    if (picture.ok) drawn[`${reference.file}#${section ?? ""}`] = picture.data.base64
  }
  return drawn
}

async function readPictures(ctx: Ctx, task: Task, markdown: string) {
  const names = new Set<string>()
  void marked.walkTokens(marked.lexer(markdown), (token) => {
    if (token.type === "image" && !/^(?:[a-z]+:|\/|\\)/i.test(token.href))
      names.add(evidenceName(token.href))
  })
  const pictures: DocumentJob["evidence"] = {}
  for (const name of names) {
    const read = await evidenceContent(ctx, `${task.repoId}~${task.slug}`, name)
    if (!read.ok) pictures[name] = { error: read.error.message }
    else if (read.data.kind !== "image" || !read.data.base64 || !read.data.type)
      pictures[name] = { error: `evidence/${name} is not a picture` }
    else pictures[name] = { type: read.data.type, base64: read.data.base64 }
  }
  return pictures
}

/** The page: the App's Geist and scripts inside it, because it is opened with no network. */
async function documentPage(job: DocumentJob): Promise<string> {
  const assets = await import("./ui-assets.ts")
  const text = (path: string) => Bun.file(path).text()
  const inline = (script: string) => script.replaceAll("</script", "<\\/script")
  const face = await appFontFace()
  const mermaid = extractFences(job.markdown).some((fence) => fence.kind === "mermaid")
    ? classicMermaid(await text(assets.UI_MERMAID_PATH))
    : null
  const data = JSON.stringify(job).replaceAll("<", "\\u003c")
  return `<!doctype html><html><head><meta charset="utf-8"><title>Document</title><meta name="ql:ready-selector" content="#${DOCUMENT_RESULT}"><style>${face}</style></head><body><span style="font-family:Geist">Document</span><script>${mermaid ?? ""}</script><script>globalThis.__qlDocument=${data}</script><script type="module">${inline(await text(assets.UI_DOCUMENT_EXPORT_PATH))}</script></body></html>`
}

async function prepared(chrome: string, html: string): Promise<Result<ExportInput>> {
  let shown = ""
  const textEnough = (rendered: string) => {
    shown = rendered
    return true
  }
  const [drawn] = await renderArtifacts(chrome, [
    { html, spec: { width: 1280, theme: "light", textEnough } },
  ])
  const left = new RegExp(`id="${DOCUMENT_RESULT}" data-result="([A-Za-z0-9+/=]+)"`).exec(
    shown,
  )?.[1]
  if (!left)
    return bad(drawn instanceof Error ? drawn.message : "The document could not be prepared.")
  const result = JSON.parse(Buffer.from(left, "base64").toString("utf8")) as
    | { input: ExportInput }
    | { error: string }
  return "error" in result ? bad(result.error) : ok(result.input)
}

/** The drawn page of the step, as the App shows it; null while there is none. */
async function drawnPage(ctx: Ctx, task: Task, step: DocumentJob["step"]): Promise<string | null> {
  const stop = await (step === "plan" ? planStop : finalStop)(ctx, task)
  return stop === null ? null : filledStopPage(ctx, task, stop)
}

/** What the App's Export hands to `exportFile` for this step. */
export async function documentExportInput(
  ctx: Ctx,
  task: Task,
  step: DocumentJob["step"],
  format: ExportFormat,
): Promise<Result<ExportInput>> {
  const page = await drawnPage(ctx, task, step)
  if (page === null) return writtenDocumentInput(ctx, task, step, { format })
  const title = documentTitle(task.title, step)
  const width = artifactMeta(page).width ?? 1280
  return ok(await artifactExportInput(title, format, [{ title, html: page, width }]))
}

/**
 * The step's document as an export draws it. `text` takes its place for a reader elsewhere: then
 * neither the task's folder nor a decision is named.
 */
export async function writtenDocumentInput(
  ctx: Ctx,
  task: Task,
  step: DocumentJob["step"],
  { format, text }: { format: ExportFormat; text?: string },
): Promise<Result<ExportInput>> {
  const chrome = findChrome((name) => ctx.env.get(name))
  if (chrome === null) return bad(NO_CHROME)
  const path = join(task.dir, folderDoc(step))
  if (!(await ctx.fs.exists(path))) return bad(`The task has no ${folderDoc(step)} yet.`)
  const markdown = text ?? (await ctx.fs.readFile(path))
  const html = await documentPage({
    step,
    format,
    markdown,
    task: text === undefined ? task.slug : task.title,
    title: documentTitle(task.title, step),
    state: text === undefined ? recordedDecision(await currentTaskGate(ctx, task)) : "",
    designs: await drawDesigns(ctx, task, markdown),
    evidence: text === undefined ? await readPictures(ctx, task, markdown) : {},
  })
  return prepared(chrome, html)
}
