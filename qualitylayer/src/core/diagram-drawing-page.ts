// The pages a headless browser opens to draw Mermaid: one diagram as a picture, or a drawn page's diagrams as
// SVG text. Each holds the bundle inline, because it is loaded with no network.

import {
  DIAGRAM_FONT,
  DIAGRAM_PALETTES,
  endLifelines,
  mermaidConfig,
  normalizeMermaidSyntax,
  titleGroupsLeft,
} from "./docs/mermaid-style.ts"
import { pageDiagramConfig, pageDiagramSource } from "./docs/page-diagram-style.ts"

/**
 * The Mermaid bundle as a classic script: a page loaded with no network cannot import it, so its
 * `export default` becomes a global. It keeps a scope of its own: the bundler's short names would
 * otherwise replace the page's own functions. Null when the bundle ends another way than the App's.
 */
export function classicMermaid(script: string): string | null {
  const tail = script.slice(-400)
  const exported = /export\s*\{\s*([\w$]+)\s+as\s+default\s*\}\s*(?:;\s*)?$/.exec(tail)
  if (exported === null) return null
  const body = script.slice(0, script.length - tail.length + exported.index)
  return `(()=>{"use strict";${body}\nglobalThis.__qlMermaid=${exported[1]};})();`.replaceAll(
    "</script",
    "<\\/script",
  )
}

export const DIAGRAM_WIDTH = 1000

const json = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c")

/** What Mermaid drew, with the lifelines ended and the group titles in their corner. */
const FINISH = `(svg)=>(${titleGroupsLeft.toString()})((${endLifelines.toString()})(svg))`

const fontFace = (font: string | null): string =>
  font === null
    ? ""
    : `@font-face{font-family:Geist;font-weight:100 900;src:url(data:font/woff2;base64,${font}) format("woff2")}`

/**
 * A page that draws one diagram with the inlined bundle in QualityLayer's style, light, as the App
 * draws it (core/docs/mermaid-style.ts): Geist loaded before Mermaid measures, the lifelines ended,
 * the group titles in their corner, on the light page colour. Its ready selector matches once the
 * SVG exists. Without the App's Geist (`font`, base64 woff2) the system face stands in.
 */
export function diagramPage(source: string, script: string, font: string | null = null): string {
  const normalized = normalizeMermaidSyntax(source)
  const draw = `(async()=>{await document.fonts.ready;const m=globalThis.__qlMermaid;m.initialize(${json(mermaidConfig("light"))});const r=await m.render("ql-diagram",${json(normalized)});document.getElementById("diagram").innerHTML=(${FINISH})(r.svg)})().catch(e=>console.error("Mermaid failed: "+(e&&e.message||e)))`
  return `<!doctype html><html><head><meta charset="utf-8"><title>Diagram</title><meta name="viewport" content="width=${DIAGRAM_WIDTH}"><meta name="ql:ready-selector" content="#diagram svg"><style>${fontFace(font)}body{margin:0;background:${DIAGRAM_PALETTES.light.paper};font-family:${DIAGRAM_FONT}}#${DIAGRAM_SECTION}{display:inline-block;padding:24px;background:${DIAGRAM_PALETTES.light.paper}}#diagram svg{display:block}</style></head><body><span style="position:absolute;opacity:0;font-weight:600">Geist</span><div id="${DIAGRAM_SECTION}"><div id="diagram"></div></div><script>${script}</script><script>${draw}</script></body></html>`
}

/** Where `drawingsPage` leaves what it drew: base64 of `{ svg }` or `{ error }` for each source. */
export const DRAWINGS = "ql-drawings"

/** A page that draws a drawn page's diagrams and leaves them as text to be read. */
export function drawingsPage(
  sources: readonly { id: string; source: string }[],
  script: string,
  font: string | null = null,
): string {
  const asked = sources.map(({ id, source }) => ({ id, source: pageDiagramSource(source) }))
  const draw = `(async()=>{await document.fonts.ready;const m=globalThis.__qlMermaid,out=[];m.initialize(${json(pageDiagramConfig())});for(const {id,source} of ${json(asked)}){try{out.push({svg:(${FINISH})((await m.render(id,source)).svg)})}catch(e){out.push({error:String(e&&e.message||e)})}}const done=document.getElementById("${DRAWINGS}");const bytes=new TextEncoder().encode(JSON.stringify(out));let text="";for(const byte of bytes)text+=String.fromCharCode(byte);done.dataset.result=btoa(text);done.style.height="1px"})()`
  return `<!doctype html><html><head><meta charset="utf-8"><title>Diagrams</title><meta name="ql:ready-selector" content="#${DRAWINGS}[data-result]"><style>${fontFace(font)}body{font-family:${DIAGRAM_FONT}}</style></head><body><span style="font-weight:600">Geist</span><div id="${DRAWINGS}" style="width:1px"></div><script>${script}</script><script>${draw}</script></body></html>`
}

/** The part of the diagram page the picture is taken of: the drawing and its margin, no more. */
export const DIAGRAM_SECTION = "picture"
