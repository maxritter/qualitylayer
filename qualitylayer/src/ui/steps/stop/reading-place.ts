// Where the person is reading on a drawn page, so the same words stay under their eyes when the agent
// draws it again: the last heading above the window's top and how far past it they are.

import type { ArtifactLayout } from "../../artifact/ArtifactPageFrame.tsx"

type Marks = Pick<ArtifactLayout, "headings" | "parts" | "height">
type Mark = { name: string; top: number }

export type ReadingPlace = { name: string | null; past: number; share: number }

/** Headings and named parts in page order; a name the page uses twice stands for its first place. */
function marksOf(layout: Marks): Mark[] {
  const all = [
    ...(layout.headings ?? []).map(({ text, top }) => ({ name: text, top })),
    ...layout.parts.map(({ label, top }) => ({ name: label, top })),
  ].sort((a, b) => a.top - b.top)
  return all.filter(({ name }, at) => all.findIndex((mark) => mark.name === name) === at)
}

export function placeAt(layout: Marks, y: number): ReadingPlace {
  const above = marksOf(layout).findLast((mark) => mark.top <= y)
  return {
    name: above?.name ?? null,
    past: y - (above?.top ?? 0),
    share: layout.height > 0 ? y / layout.height : 0,
  }
}

/** The same place on the page as it is now; a heading that is gone falls back to the same share. */
export function placeOn(layout: Marks, place: ReadingPlace): number {
  const found = marksOf(layout).find((mark) => mark.name === place.name)
  if (found !== undefined || place.name === null) return (found?.top ?? 0) + place.past
  return Math.round(place.share * layout.height)
}
