import { hasExistingThemeToggle } from "../core/export/theme-toggle.ts"
import type { ExportFile, ExportInput, ExportPage } from "../core/export/types.ts"
import { zip } from "../core/export/zip.ts"
import type { CommentLayer } from "../core/share/comment-layer.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { withoutBridge } from "./artifact-bridge.ts"
import { designBodies } from "./export-design.ts"
import { darkLook } from "./export-document-body.ts"
import { htmlDocument, renderHtmlToPdf, renderPagePictures } from "./export-files-html.ts"
import {
  MAX_BYTES,
  parseExportInput,
  sha256Hex,
  suppliedAssets,
  utf8Bytes,
} from "./export-files-validate.ts"
import { leavesWhole, liveDocument, runsScripts } from "./export-live.ts"
import { markdownDocument, richDocument } from "./export-markdown.ts"
import { withAllViews } from "./export-views.ts"
import { withDiagrams } from "./page-diagrams.ts"

let exporting = false

function exportStem(name: string): string {
  const safe = name.replace(/\.(pdf|png|html?|md|zip)$/i, "").replace(/[^a-z0-9._-]+/gi, "-")
  let start = 0
  let end = safe.length
  while (start < end && (safe[start] === "." || safe[start] === "-")) start++
  while (end > start && (safe[end - 1] === "." || safe[end - 1] === "-")) end--
  return safe.slice(start, end).slice(0, 100) || "export"
}

const printable = ({ html, kind }: ExportPage) =>
  kind === "document" ? html : withAllViews(withoutBridge(html))

/** A file has a switch as soon as one of its pages can turn dark with it. */
function turnsDark(pages: readonly ExportPage[]): "switch" | "system" | null {
  const looks = pages.map(darkLook)
  return looks.find((look) => look === "switch") ?? looks.find((look) => look !== null) ?? null
}

type BuiltExport = {
  file: Uint8Array
  extension: string
  type: string
  warning?: string
}

function buildMarkdownArchive(
  input: ExportInput,
  stem: string,
  assets: readonly { name: string; bytes: Uint8Array }[],
): BuiltExport {
  const manifest = {
    version: 1,
    title: input.title,
    ...(input.revision ? { revision: input.revision } : {}),
    pages: input.pages.map((page) => ({ title: page.title, sourceSha256: sha256Hex(page.html) })),
    assets: assets.map((asset) => ({ name: asset.name, sha256: sha256Hex(asset.bytes) })),
  }
  const markdown = utf8Bytes(input.markdown ?? "")
  const file = zip(
    [
      { name: `${stem}.md`, bytes: markdown },
      ...assets,
      {
        name: "manifest.json",
        bytes: utf8Bytes(
          JSON.stringify({ ...manifest, markdownSha256: sha256Hex(markdown) }, null, 2),
        ),
      },
    ],
    MAX_BYTES,
  )
  return { file, extension: "zip", type: "application/zip" }
}

function packPngExport(pictures: Uint8Array[]): BuiltExport {
  if (pictures.length === 1) {
    return { file: pictures[0] ?? new Uint8Array(), extension: "png", type: "image/png" }
  }
  const file = zip(
    pictures.map((picture, index) => ({
      name: `page-${String(index + 1).padStart(2, "0")}.png`,
      bytes: picture,
    })),
    MAX_BYTES,
  )
  return { file, extension: "zip", type: "application/zip" }
}

/** A Markdown export: the document the App prepared, or the pages themselves written out. */
async function buildMarkdown(
  ctx: Ctx,
  input: ExportInput,
  stem: string,
  assets: ReturnType<typeof suppliedAssets>,
): Promise<BuiltExport> {
  if (input.markdown?.trim()) return buildMarkdownArchive(input, stem, assets)
  if (input.copy) {
    const { html, warning } = await richDocument(ctx, input)
    return {
      file: utf8Bytes(html),
      extension: "html",
      type: "text/html;charset=utf-8",
      ...(warning ? { warning } : {}),
    }
  }
  const { markdown, pictures, warning } = await markdownDocument(
    ctx,
    input,
    ({ name }) => `assets/${name}`,
  )
  const named = pictures.map(({ name, bytes }) => ({ name: `assets/${name}`, bytes }))
  const archive = buildMarkdownArchive({ ...input, markdown }, stem, named)
  return { ...archive, ...(warning ? { warning } : {}) }
}

async function buildRenderedExport(
  ctx: Ctx,
  input: ExportInput,
  assets: ReturnType<typeof suppliedAssets>,
  layer: CommentLayer | null,
): Promise<BuiltExport> {
  if (input.format === "png") {
    const pictures = await renderPagePictures(ctx, input, assets)
    return packPngExport(pictures)
  }
  if (input.format === "html" && input.pages.some(runsScripts) && input.pages.every(leavesWhole))
    return {
      file: utf8Bytes(liveDocument(input.title, input.pages, layer?.list)),
      extension: "html",
      type: "text/html;charset=utf-8",
    }
  const hasOwnToggle = input.pages.some((page) => hasExistingThemeToggle(page.html))
  // Paper cannot be switched: every alternative of a page's switch is printed.
  const printed =
    input.format === "pdf"
      ? { ...input, pages: input.pages.map((page) => ({ ...page, html: printable(page) })) }
      : input
  const { bodies, warning } = await designBodies(ctx, printed, assets)
  const html = htmlDocument(input.title, bodies, "", {
    turnsDark: input.format === "html" && !hasOwnToggle ? turnsDark(input.pages) : null,
    comments: input.format === "html" ? (layer?.pins ?? "") : "",
  })
  if (input.format === "html") {
    return { file: utf8Bytes(html), extension: "html", type: "text/html;charset=utf-8" }
  }
  const maxWidth = input.pages.reduce((w, page) => Math.max(w, page.width), 0)
  return {
    file: await renderHtmlToPdf(ctx, html, maxWidth),
    extension: "pdf",
    type: "application/pdf",
    ...(warning ? { warning } : {}),
  }
}

/** In a Markdown file a diagram stays Mermaid's own text, which GitHub and most readers draw. */
async function withDrawnPages(ctx: Ctx, input: ExportInput): Promise<ExportInput> {
  if (input.format === "markdown" && !input.copy) return input
  const pages: ExportPage[] = []
  for (const page of input.pages)
    pages.push({ ...page, html: (await withDiagrams(ctx, page.html)).html })
  return { ...input, pages }
}

/** Already-read App content only: no project paths, permanent output directory or extra read authority. */
export async function exportFile(
  ctx: Ctx,
  value: unknown,
  /** The comments that travel with a shared page; the App's own exports have none. */
  layer: CommentLayer | null = null,
): Promise<Result<ExportFile>> {
  if (exporting) {
    return err({
      code: "bad_args",
      message: "Another export is running. Try again when it finishes.",
    })
  }
  exporting = true
  try {
    const input = await withDrawnPages(ctx, parseExportInput(value))
    const assets = suppliedAssets(input)
    const stem = exportStem(input.name)
    const built =
      input.format === "markdown"
        ? await buildMarkdown(ctx, input, stem, assets)
        : await buildRenderedExport(ctx, input, assets, layer)
    if (built.file.length > MAX_BYTES) throw new Error("Export exceeds 20 MiB")
    return ok({
      name: `${stem}.${built.extension}`,
      type: built.type,
      base64: Buffer.from(built.file).toString("base64"),
      ...(built.warning ? { warning: built.warning } : {}),
    })
  } catch (cause) {
    return err({
      code: "bad_args",
      message: cause instanceof Error ? cause.message : "The export could not be generated",
    })
  } finally {
    exporting = false
  }
}
