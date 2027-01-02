// Where the sections of two versions stand on their drawn pages, and which height of the one belongs to
// which of the other, so both keep the same section under the eye.

import { type SectionPair, TOP, type VersionSection } from "../../core/artifact/version-changes.ts"
import type { ArtifactLayout } from "./ArtifactPageFrame.tsx"

export type Box = { x: number; y: number; w: number; h: number }
export type Side = "from" | "to"
export type Mark = Box & { at: number; gone: boolean; words: string }

const flat = (words: string) => words.replace(/\s+/g, " ").trim()

/** A section on the page as it reported itself: its own element, its heading, or what stands above all. */
function boxOf(section: VersionSection, { parts, headings = [], width, height }: ArtifactLayout) {
  const part = parts.find(({ id }) => id === section.id)
  if (part) return { x: part.left, y: part.top, w: part.width, h: part.height }
  if (section.id === TOP) {
    const [first] = parts
    const top = first?.top ?? headings[0]?.top ?? height
    return { x: first?.left ?? 0, y: 0, w: first?.width ?? width, h: top }
  }
  const main = headings.filter(({ level }) => level < 3)
  const at = main.findIndex(({ text }) => flat(text) === flat(section.id))
  const heading = main[at]
  if (!heading) return undefined
  return { x: 0, y: heading.top, w: width, h: (main[at + 1]?.top ?? height) - heading.top }
}

export const boxesOf = (pairs: readonly SectionPair[], side: Side, layout: ArtifactLayout) =>
  pairs.map((pair) => {
    const section = pair[side]
    return section && boxOf(section, layout)
  })

/** A frame on every changed section, and an empty one where the other page has a section more. */
export function marksOf(
  pairs: readonly SectionPair[],
  side: Side,
  boxes: readonly (Box | undefined)[],
): Mark[] {
  let last: Box | undefined
  let at = -1
  return pairs.flatMap((pair, index): Mark[] => {
    const box = boxes[index]
    if (box) last = box
    if (!pair.changed) return []
    at += 1
    if (box) return [{ ...box, at, gone: false, words: "" }]
    if (pair[side]) return []
    const words = `${(pair.from ?? pair.to)?.words}: ${side === "to" ? "not here any more" : "not here yet"}`
    const { x = 0, y = 0, w = 600, h = 0 } = last ?? {}
    return [{ x, y: y + h + 6, w, h: 0, at, gone: true, words }]
  })
}

/** Heights that belong together: the top and the end of every section both pages have, in order. */
function meetings(from: readonly (Box | undefined)[], to: readonly (Box | undefined)[]) {
  const pairs = from.flatMap((a, at) => {
    const b = to[at]
    return a && b ? [[a.y, b.y] as const, [a.y + a.h, b.y + b.h] as const] : []
  })
  const rising: (readonly [number, number])[] = [[0, 0]]
  for (const [a, b] of pairs) {
    const [a0, b0] = rising.at(-1) as readonly [number, number]
    if (a >= a0 && b >= b0) rising.push([a, b])
  }
  return rising
}

/** The height on the other page that shows what stands at `y` on this one. */
export function across(
  from: readonly (Box | undefined)[],
  to: readonly (Box | undefined)[],
  y: number,
): number {
  const points = meetings(from, to)
  const at = points.findLastIndex(([a]) => a <= y)
  const [a0, b0] = points[Math.max(0, at)] as readonly [number, number]
  const next = points[at + 1]
  if (at < 0 || !next || next[0] === a0) return b0 + y - a0
  return b0 + ((y - a0) / (next[0] - a0)) * (next[1] - b0)
}
