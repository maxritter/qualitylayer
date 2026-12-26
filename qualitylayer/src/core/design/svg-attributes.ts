// The attributes a wireframe drawing may carry, read strictly: quoted, known, once each, no active value.

import {
  atEnd,
  readName,
  readUntil,
  refuse,
  type SvgCursor,
  skipSpaces,
  take,
} from "./svg-cursor.ts"

const ALLOWED_ATTRS = new Set([
  "viewbox",
  "xmlns",
  "class",
  "d",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "width",
  "height",
  "points",
  "fill",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "opacity",
  "font-size",
  "font-weight",
  "text-anchor",
  "dominant-baseline",
  "transform",
  "aria-label",
  "aria-hidden",
  "role",
])

const CANONICAL_ATTR_NAME: Record<string, string> = {
  viewbox: "viewBox",
}

const ALLOWED_COLORS = new Set(["currentcolor", "none", "transparent"])
const ACTIVE_VALUES = ["javascript:", "data:", "http://", "https://", "url(", "expression("]

export type SvgAttribute = [name: string, value: string]

function checkName(name: string, tag: string, seen: Set<string>): void {
  if (name.startsWith("on")) refuse(`event handler attribute "${name}" is not allowed`)
  if (!ALLOWED_ATTRS.has(name)) refuse(`disallowed SVG attribute "${name}"`)
  if (seen.has(name)) refuse(`duplicate SVG attribute "${name}" on <${tag}>`)
  seen.add(name)
}

function checkValue(name: string, value: string): void {
  if (value.includes("<") || value.includes(">")) {
    refuse(`angle bracket is not allowed in attribute "${name}"`)
  }
  if (name === "xmlns") {
    if (value.trim() !== "http://www.w3.org/2000/svg") refuse("invalid xmlns on svg")
    return
  }
  const lower = value.trim().toLowerCase()
  if (ACTIVE_VALUES.some((active) => lower.includes(active))) {
    refuse(`disallowed URL or active expression in attribute "${name}"`)
  }
  if ((name === "fill" || name === "stroke") && !ALLOWED_COLORS.has(lower)) {
    refuse(`attribute "${name}" must use currentColor, none, or transparent`)
  }
}

function readQuotedValue(st: SvgCursor, name: string, tag: string): string {
  skipSpaces(st)
  if (!take(st, "=")) refuse(`unquoted or valueless attribute "${name}" on <${tag}>`)
  skipSpaces(st)
  const quote = st.src[st.i]
  if (quote !== '"' && quote !== "'") refuse(`unquoted attribute "${name}" on <${tag}>`)
  st.i += 1
  const value = readUntil(st, quote)
  if (!take(st, quote)) refuse(`unterminated attribute "${name}" on <${tag}>`)
  return value
}

function readAttribute(st: SvgCursor, tag: string, seen: Set<string>): SvgAttribute {
  const name = readName(st)?.toLowerCase()
  if (name === undefined) refuse(`malformed SVG attributes on <${tag}>`)
  checkName(name, tag, seen)
  const value = readQuotedValue(st, name, tag)
  checkValue(name, value)
  return [CANONICAL_ATTR_NAME[name] ?? name, value]
}

/** Reads the rest of an opening tag, up to and including its `>` or `/>`. */
export function readAttributes(
  st: SvgCursor,
  tag: string,
): { attrs: SvgAttribute[]; selfClosing: boolean } {
  const attrs: SvgAttribute[] = []
  const seen = new Set<string>()
  while (!atEnd(st)) {
    skipSpaces(st)
    if (take(st, ">")) return { attrs, selfClosing: false }
    if (take(st, "/>")) return { attrs, selfClosing: true }
    attrs.push(readAttribute(st, tag, seen))
  }
  return refuse(`unclosed SVG tag <${tag}>`)
}
