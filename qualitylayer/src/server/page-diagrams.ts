// Draws a page's diagrams where no App does it: in a file that leaves (an export, a shared page) and in
// the pictures and checks an agent asks for. One headless browser draws all of a page's diagrams, and
// what was drawn once is kept while this process runs.

import { createHash } from "node:crypto"
import { diagramsNamed, fillDiagrams } from "../core/artifact/diagrams.ts"
import { classicMermaid, DRAWINGS, drawingsPage } from "../core/diagram-drawing-page.ts"
import { geistFromStylesheet } from "../core/docs/mermaid-style.ts"
import { asPartOfPage } from "../core/docs/page-diagram-style.ts"
import type { Ctx } from "../ctx.ts"
import { findChrome, renderArtifacts } from "./render.ts"

type Drawing = { svg: string } | { error: string }

const KEPT = 64
const TIMEOUT_MS = 30_000
const kept = new Map<string, Drawing>()

const idOf = (source: string): string =>
  `ql-${createHash("sha256").update(source).digest("hex").slice(0, 12)}`

async function drawIn(chrome: string, sources: readonly string[]): Promise<Drawing[]> {
  const { UI_CSS_PATH, UI_MERMAID_PATH } = await import("./ui-assets.ts")
  const script = classicMermaid(await Bun.file(UI_MERMAID_PATH).text())
  if (script === null) return []
  const font = geistFromStylesheet(await Bun.file(UI_CSS_PATH).text())
  const asked = sources.map((source) => ({ id: idOf(source), source }))
  let shown = ""
  const textEnough = (rendered: string) => {
    shown = rendered
    return true
  }
  const html = drawingsPage(asked, script, font)
  const spec = { width: 1280, theme: "light" as const, textEnough }
  await renderArtifacts(chrome, [{ html, spec }], { timeoutMs: TIMEOUT_MS })
  const left = new RegExp(`id="${DRAWINGS}"[^>]*data-result="([A-Za-z0-9+/=]+)"`).exec(shown)?.[1]
  return left ? (JSON.parse(Buffer.from(left, "base64").toString("utf8")) as Drawing[]) : []
}

async function drawNew(ctx: Ctx, sources: readonly string[]): Promise<void> {
  const missing = sources.filter((source) => !kept.has(source))
  const chrome = missing.length === 0 ? null : findChrome((name) => ctx.env.get(name))
  if (chrome === null) return
  const drawn = await drawIn(chrome, missing).catch(() => [])
  for (const [index, source] of missing.entries()) {
    const drawing = drawn[index]
    if (drawing === undefined) continue
    kept.set(source, "error" in drawing ? drawing : { svg: asPartOfPage(drawing.svg, source) })
  }
}

const forget = () => {
  for (const source of [...kept.keys()].slice(0, Math.max(0, kept.size - KEPT))) kept.delete(source)
}

/**
 * The page with its diagrams drawn. Without a browser they keep their text, which reads on its own.
 * `problems`: what Mermaid could not read, in its words.
 */
export async function withDiagrams(
  ctx: Ctx,
  html: string,
): Promise<{ html: string; problems: string[] }> {
  const sources = diagramsNamed(html)
  if (sources.length === 0) return { html, problems: [] }
  await drawNew(ctx, sources)
  const drawn = new Map<string, string>()
  const problems: string[] = []
  for (const source of sources) {
    const drawing = kept.get(source)
    if (drawing === undefined) continue
    if ("error" in drawing) problems.push(`${source.split("\n")[0]}: ${drawing.error}`)
    else drawn.set(source, drawing.svg)
  }
  forget()
  return { html: fillDiagrams(html, drawn), problems }
}
