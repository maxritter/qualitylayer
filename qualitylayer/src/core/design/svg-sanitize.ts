// Strict XML-tokenized allowlist validator & canonical serializer for custom wireframe SVGs.
// Browser-safe (zero Node/Bun imports). Rejects active content, styles, external refs,
// unquoted/malformed attributes, angle brackets in attribute values, and unknown tags.

import { readAttributes } from "./svg-attributes.ts"
import {
  atEnd,
  readName,
  readUntil,
  refuse,
  type SvgCursor,
  SvgRefusal,
  skipSpaces,
  take,
} from "./svg-cursor.ts"

const ALLOWED_TAGS = new Set([
  "svg",
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
])

const NOT_ALLOWED_MARKUP =
  "SVG comments, DOCTYPE, CDATA, and processing instructions are not allowed"
const SINGLE_ROOT = "SVG drawing must be a single root <svg>...</svg> element"

export type SvgCheckResult = { ok: true; svg: string } | { ok: false; reason: string }

/** What was read so far: the open tags, the canonical output, and what the root declared. */
type SvgReading = {
  st: SvgCursor
  stack: string[]
  out: string[]
  hasViewBox: boolean
  rootSeen: boolean
}

function escText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

function escAttr(value: string): string {
  return escText(value).replaceAll('"', "&quot;").replaceAll("'", "&#39;")
}

function readTextContent({ st, stack, out }: SvgReading): void {
  const text = readUntil(st, "<")
  if (text.includes(">")) refuse("unexpected '>' in SVG text content")
  if (stack.length > 0) out.push(escText(text))
  else if (text.trim() !== "") refuse(SINGLE_ROOT)
}

function readClosingTag({ st, stack, out }: SvgReading): void {
  skipSpaces(st)
  const tag = readName(st)?.toLowerCase()
  if (tag === undefined) refuse("malformed closing SVG tag")
  skipSpaces(st)
  if (!take(st, ">")) refuse(`malformed closing tag </${tag}>`)
  if (!ALLOWED_TAGS.has(tag)) refuse(`disallowed SVG element <${tag}>`)
  if (stack.pop() !== tag) refuse(`mismatched closing tag </${tag}>`)
  out.push(`</${tag}>`)
}

/** Only the first element is an `<svg>`, and only that one stands outside another element. */
function checkPlace(reading: SvgReading, tag: string): void {
  if (reading.stack.length > 0) {
    if (tag === "svg") refuse("nested <svg> elements are not allowed")
    return
  }
  if (tag !== "svg" || reading.rootSeen) refuse(SINGLE_ROOT)
  reading.rootSeen = true
}

function readOpeningTag(reading: SvgReading): void {
  const { st, stack, out } = reading
  const tag = readName(st)?.toLowerCase()
  if (tag === undefined) refuse("malformed opening SVG tag")
  if (!ALLOWED_TAGS.has(tag)) refuse(`disallowed SVG element <${tag}>`)
  checkPlace(reading, tag)
  const { attrs, selfClosing } = readAttributes(st, tag)
  if (tag === "svg") {
    reading.hasViewBox = attrs.some(([name, value]) => name === "viewBox" && value.trim() !== "")
  }
  const serialized = attrs.map(([name, value]) => ` ${name}="${escAttr(value)}"`).join("")
  if (!selfClosing) stack.push(tag)
  out.push(`<${tag}${serialized}${selfClosing ? "/>" : ">"}`)
}

function readMarkup(reading: SvgReading): void {
  const { st } = reading
  st.i += 1
  if (st.src[st.i] === "!" || st.src[st.i] === "?") refuse(NOT_ALLOWED_MARKUP)
  if (take(st, "/")) readClosingTag(reading)
  else readOpeningTag(reading)
}

function canonicalSvg(src: string): string {
  if (src === "") refuse("SVG drawing is empty")
  if (src.length > 64 * 1024) refuse("SVG drawing exceeds 64 KB limit")
  if (/<!--|<!DOCTYPE|<!\[CDATA\[|<\?/i.test(src)) refuse(NOT_ALLOWED_MARKUP)
  const st: SvgCursor = { src, i: 0 }
  const reading: SvgReading = { st, stack: [], out: [], hasViewBox: false, rootSeen: false }
  while (!atEnd(st)) {
    if (st.src[st.i] === "<") readMarkup(reading)
    else readTextContent(reading)
  }
  if (!reading.rootSeen || reading.stack.length > 0) {
    refuse("unclosed or missing root <svg> element")
  }
  if (!reading.hasViewBox) refuse("root <svg> must declare a viewBox attribute")
  return reading.out.join("")
}

/** Validate and canonically re-serialize a custom wireframe SVG string. */
export function validateWireframeSvg(raw: string): SvgCheckResult {
  const src = raw.trim()
  try {
    return { ok: true, svg: canonicalSvg(src) }
  } catch (error) {
    if (error instanceof SvgRefusal) return { ok: false, reason: error.message }
    throw error
  }
}
