// Artifact pages as one Markdown text with its pictures. The words come from the page itself
// (core/stop/markdown.ts); what a page draws, words cannot say, so each section with a drawing gets a
// picture of itself. Without a browser the text stands alone.

import { marked } from "marked"
import type { ExportInput, ExportPage } from "../core/export/types.ts"
import { drawings, type PageSection, pageMarkdown } from "../core/stop/markdown.ts"
import type { Ctx } from "../ctx.ts"
import { withoutBridge } from "./artifact-bridge.ts"
import { MAX_BYTES, MAX_PIXELS, pngSize } from "./export-files-validate.ts"
import { runsScripts } from "./export-live.ts"
import { withAllViews } from "./export-views.ts"
import { findChrome, renderArtifacts } from "./render.ts"

/** The most pictures one export draws; a page with more sections keeps the words of the rest. */
const PICTURES = 40

type Picture = { name: string; bytes: Uint8Array }
type MarkdownDocument = { markdown: string; pictures: Picture[]; warning?: string }

const BUDGET = { maxBytes: MAX_BYTES, maxPixels: MAX_PIXELS, timeoutMs: 60_000 }

/** What the page shows once its scripts ran; the page as written where they cannot run. */
async function shownHtml(chrome: string, page: ExportPage, html: string): Promise<string> {
  if (!runsScripts({ ...page, html })) return html
  let shown = html
  const spec = {
    width: page.width,
    theme: "light" as const,
    ...(page.state ? { state: page.state } : {}),
    textEnough: (rendered: string) => {
      shown = rendered
      return true
    },
  }
  await renderArtifacts(chrome, [{ html, spec }], BUDGET)
  return shown
}

/** One picture for each drawn section; a page with a drawing but no named section gets one of the whole. */
async function drawPictures(
  chrome: string,
  page: ExportPage,
  html: string,
  { sections, loose }: ReturnType<typeof drawings>,
) {
  const parts: (PageSection | null)[] = sections.length > 0 ? sections : loose ? [null] : []
  const asked = parts.slice(0, PICTURES)
  const drawn = await renderArtifacts(
    chrome,
    asked.map((part) => ({
      html,
      spec: {
        width: page.width,
        theme: "light" as const,
        refuseClipped: true,
        ...(part ? { section: part.id } : {}),
        ...(page.state ? { state: page.state } : {}),
      },
    })),
    BUDGET,
  )
  const found = new Map<string | null, Uint8Array>()
  asked.forEach((part, at) => {
    const png = drawn[at]
    if (!(png instanceof Uint8Array) || png.byteLength === 0) return
    pngSize(png)
    found.set(part?.id ?? null, png)
  })
  return { found, missing: parts.length - found.size }
}

const fileName = (page: number, pages: number, part: string | null): string => {
  const name = (part ?? "page").replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 80)
  return `${pages > 1 ? `${page + 1}-` : ""}${name}.png`
}

type PageText = { text: string; pictures: Picture[]; missing: number }

async function pageText(
  chrome: string | null,
  page: ExportPage,
  at: { index: number; of: number },
  address: (picture: Picture) => string,
): Promise<PageText> {
  const written = withoutBridge(page.html)
  const asked = {
    ...(page.section ? { part: page.section } : {}),
    ...(page.state ? { state: page.state } : {}),
  }
  if (chrome === null)
    return {
      text: pageMarkdown(written, asked),
      pictures: [],
      missing: drawings(written, asked).sections.length,
    }
  const source = withAllViews(written)
  const shown = await shownHtml(chrome, page, source)
  const { found, missing } = await drawPictures(chrome, page, source, drawings(shown, asked))
  const pictures = new Map<string | null, Picture>(
    [...found].map(([part, bytes]) => [part, { name: fileName(at.index, at.of, part), bytes }]),
  )
  const own = pageMarkdown(shown, {
    ...asked,
    picture: ({ id }) => {
      const picture = pictures.get(id)
      return picture ? address(picture) : null
    },
  })
  const whole = pictures.get(null)
  const text = whole ? `${own}\n![${page.title.replace(/[[\]\\]/g, "")}](${address(whole)})\n` : own
  return { text, pictures: [...pictures.values()], missing }
}

/** What the person reads beside a text that lacks some of its pictures. */
function missingWords(chrome: string | null, missing: number): string | undefined {
  if (missing === 0) return undefined
  return chrome === null
    ? "Chrome was not found, so the text comes without its pictures."
    : `${missing === 1 ? "One picture" : `${missing} pictures`} could not be drawn, so only the words are there.`
}

export async function markdownDocument(
  ctx: Ctx,
  input: ExportInput,
  address: (picture: Picture) => string,
): Promise<MarkdownDocument> {
  const chrome = findChrome((name) => ctx.env.get(name))
  const texts: PageText[] = []
  for (const [index, page] of input.pages.entries())
    texts.push(await pageText(chrome, page, { index, of: input.pages.length }, address))
  const markdown = texts
    .map(({ text }, index) =>
      /^# /m.test(text) || text === "" ? text : `# ${input.pages[index]?.title ?? ""}\n\n${text}`,
    )
    .filter(Boolean)
    .join("\n")
  if (markdown.trim() === "") throw new Error("The page has no words to write out.")
  const warning = missingWords(
    chrome,
    texts.reduce((sum, { missing }) => sum + missing, 0),
  )
  return {
    markdown,
    pictures: texts.flatMap(({ pictures }) => pictures),
    ...(warning ? { warning } : {}),
  }
}

const dataUrl = (picture: Picture) =>
  `data:image/png;base64,${Buffer.from(picture.bytes).toString("base64")}`

/**
 * The same text for the clipboard: formatted, its pictures inside, as Confluence, Jira and Google Docs
 * take it. HTML the page's words might spell out is left out.
 */
export async function richDocument(ctx: Ctx, input: ExportInput) {
  const made = await markdownDocument(ctx, input, dataUrl)
  const renderer = new marked.Renderer()
  renderer.html = () => ""
  const html = await marked.parse(made.markdown, { renderer })
  return { html, ...(made.warning ? { warning: made.warning } : {}) }
}
