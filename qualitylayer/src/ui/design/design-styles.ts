// A design's own layout and tokens as inline styles, each value held to a sane range.

import type { CSSProperties } from "react"
import type { ResolvedProjectNode } from "../../core/design/project-components.ts"
import type { DesignModel } from "../../core/design/schema.ts"
import { numberOf } from "./project-component-parts.tsx"

const lengths = ["top", "right", "bottom", "left"] as const
const alignments = new Set(["start", "end", "center", "stretch"])

export function layoutStyle({ node }: ResolvedProjectNode): CSSProperties {
  const layout = node.layout
  const style: CSSProperties = {}
  if (node.gap !== undefined) style.gap = numberOf(node.gap, 12, 0, 256)
  if (node.kind === "grid" && node.columns)
    style.gridTemplateColumns = `repeat(${Math.round(numberOf(node.columns, 1, 1, 16))}, minmax(0, 1fr))`
  if (!layout) return style
  const { align, width, place, self, padding, span } = layout
  if (typeof align === "string" && alignments.has(align)) style.alignItems = align
  if (typeof self === "string" && alignments.has(self)) style.alignSelf = self
  if (typeof place === "string" && alignments.has(place)) style.justifyContent = place
  if (width === "hug") style.width = "fit-content"
  if (width === "fill") style.width = "100%"
  if (typeof width === "number") style.width = numberOf(width, 0, 0, 4000)
  if (typeof span === "number") style.gridColumn = `span ${Math.round(numberOf(span, 1, 1, 16))}`
  if (padding && typeof padding === "object")
    style.padding = lengths
      .map((side) => `${numberOf((padding as Record<string, unknown>)[side], 0, 0, 400)}px`)
      .join(" ")
  return style
}

export function tokenStyle({ tokens }: DesignModel) {
  const style: Record<string, string> = {}
  if (tokens.radius !== undefined) style["--pc-radius"] = `${numberOf(tokens.radius, 8, 0, 64)}px`
  if (tokens.spacing !== undefined) style["--pc-space"] = `${numberOf(tokens.spacing, 4, 0, 40)}px`
  for (const size of ["xs", "sm", "base", "lg", "xl", "2xl"]) {
    const value = tokens.font?.[size]
    if (typeof value === "number") style[`--pc-font-${size}`] = `${numberOf(value, 16, 8, 80)}px`
  }
  for (const [key, color] of Object.entries(tokens.greys ?? {}))
    if (
      /^(?:[1-9]00|50|950|ink|line|paper|muted)$/.test(key) &&
      /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color)
    )
      style[`--pc-grey-${key}`] = color
  return style as CSSProperties
}
