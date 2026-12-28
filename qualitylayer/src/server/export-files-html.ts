import { followSystem } from "../core/export/system-theme.ts"
import {
  APP_EXPORT_SYSTEM_CSS,
  APP_EXPORT_THEME_CONTROL,
  APP_EXPORT_THEME_CSS,
  hasExistingThemeToggle,
} from "../core/export/theme-toggle.ts"
import type { ExportInput } from "../core/export/types.ts"
import { COMMENT_LAYER_SOURCE } from "../core/share/comment-layer.ts"
import type { Ctx } from "../ctx.ts"
import { withoutBridge } from "./artifact-bridge.ts"
import { documentBody, type SuppliedAsset } from "./export-document-body.ts"
import { figureStyles } from "./export-figures.ts"
import { escapeHtml, MAX_BYTES, MAX_PIXELS, pngSize } from "./export-files-validate.ts"
import { findChrome, NO_CHROME, renderArtifacts } from "./render.ts"

export { documentBody } from "./export-document-body.ts"
export { renderStaticComponentFallbackHtml } from "./export-live-frames.ts"

const BUDGET = { maxBytes: MAX_BYTES, maxPixels: MAX_PIXELS, timeoutMs: 60_000 }
/** No script runs in an exported file, but for our own one where comments travel with it. */
const policyWith = (scripts: string) =>
  `default-src 'none'; script-src ${scripts}; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`

export function htmlDocument(
  title: string,
  content: string,
  styles = "",
  {
    turnsDark = null,
    comments = "",
  }: { turnsDark?: "switch" | "system" | null; comments?: string } = {},
): string {
  const look = hasExistingThemeToggle(content) ? null : turnsDark
  const toggleStyles = {
    switch: () => followSystem(APP_EXPORT_THEME_CSS),
    system: () => APP_EXPORT_SYSTEM_CSS,
    none: () => "",
  }[look ?? "none"]()
  const toggleMarkup = look === "switch" ? APP_EXPORT_THEME_CONTROL : ""
  const sheet = look === null ? ' style="color-scheme:light"' : ""
  return `<!doctype html><html lang="en" data-theme="light"${sheet}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policyWith(comments ? COMMENT_LAYER_SOURCE : "'none'")}"><title>${escapeHtml(title)}</title><style>*{box-sizing:border-box;print-color-adjust:exact;-webkit-print-color-adjust:exact}html{color-scheme:light;background:white;color:#171717}body{margin:0 auto;font:15px/1.5 system-ui,sans-serif}img,svg{max-width:100%;height:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere}.document:not(.artifact-page) table{border-collapse:collapse;width:100%;table-layout:auto}.document:not(.artifact-page) td,.document:not(.artifact-page) th{border:1px solid #bbb;padding:6px;text-align:left;overflow-wrap:anywhere;word-break:normal}[data-export-short-cell]{white-space:nowrap}.document:not(.artifact-page) td:first-child{min-width:3ch}.document{max-width:680px;margin:0 auto;break-after:page;overflow-wrap:break-word}.document:last-child{break-after:auto}.document.artifact-page{max-width:none;width:100%;height:auto!important;max-height:none!important;overflow:visible!important}@page{size:A4;margin:12mm}h1,h2,h3,h4{break-after:avoid}img,svg,tr,figure,pre,blockquote{break-inside:avoid}[data-ql-view]{break-inside:avoid}figure:has([data-ql-view]~[data-ql-view]){break-inside:auto}${figureStyles}${toggleStyles}${styles}</style></head><body>${toggleMarkup}${content}${comments}</body></html>`
}

export async function renderPagePictures(
  ctx: Ctx,
  input: ExportInput,
  assets: SuppliedAsset[],
  /** Whether what page `index` shows can stand as text; its picture is then left out (empty). */
  textEnough?: (index: number, html: string) => boolean,
): Promise<Uint8Array[]> {
  const chrome = findChrome((name) => ctx.env.get(name))
  if (!chrome) throw new Error(NO_CHROME)
  const rendered = await renderArtifacts(
    chrome,
    input.pages.map((page, index) => ({
      // The viewer's bridge stays out of the picture: it would show the page's default state again
      // after the renderer selected the asked one, leaving both hidden.
      html:
        page.kind === "document"
          ? htmlDocument(page.title, documentBody(page, assets))
          : withoutBridge(page.html),
      spec: {
        width: page.width,
        section: page.section,
        ...(page.state ? { state: page.state } : {}),
        theme: "light" as const,
        refuseClipped: true,
        requireVisibleContent: true,
        ...(textEnough ? { textEnough: (html: string) => textEnough(index, html) } : {}),
      },
    })),
    BUDGET,
  )
  return rendered.map((picture) => {
    if (picture instanceof Error) throw picture
    if (picture.byteLength > 0 || !textEnough) pngSize(picture)
    return picture
  })
}

export async function renderHtmlToPdf(
  ctx: Ctx,
  html: string,
  pageWidth = 1000,
): Promise<Uint8Array> {
  const chrome = findChrome((name) => ctx.env.get(name))
  if (!chrome) throw new Error(NO_CHROME)
  const width = Math.max(800, Math.min(1200, pageWidth || 1000))
  const [pdf] = await renderArtifacts(
    chrome,
    [{ html, spec: { width, theme: "light", format: "pdf" } }],
    BUDGET,
  )
  if (!pdf || pdf instanceof Error) throw pdf ?? new Error("PDF generation returned no file")
  if (!Buffer.from(pdf.subarray(0, 5)).equals(Buffer.from("%PDF-")))
    throw new Error("PDF generation returned an invalid file")
  return pdf
}
