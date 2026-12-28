// An artifact place chosen with Feedback, as the quick field shows it: its path (each part widens the
// place to it), the other places by number, + to add one, and Send's pins. Task artifacts and
// Library artifacts open the same field; only where the words go differs.

import type { ArtifactPlace } from "../agent-window/conversation/context-draft.ts"
import type { ArtifactPageMark } from "../artifact/ArtifactPage.tsx"
import type { ArtifactMark } from "../artifact/ArtifactPageFrame.tsx"
import { clip, type QuickAskMark } from "./store.ts"

const fallbackName: Record<ArtifactMark["mark"], string> = {
  spot: "Spot",
  element: "Element",
  region: "Area",
  text: "Words",
}

/** A place in a few words: the last part of its path, else what kind of mark it is. */
export function placeName(mark: ArtifactMark): string {
  return mark.path?.at(-1) ?? (mark.quote ? clip(mark.quote, 32) : fallbackName[mark.mark])
}

/** The place's path for the field: its named parts, else one word for what it is. */
export function placePath(mark: ArtifactMark): string[] {
  return mark.path?.length ? [...mark.path] : [placeName(mark)]
}

/** Each place for the agent: its path, where it is in page pixels, its selector and words. */
export function artifactPlaces(marks: readonly ArtifactMark[]): ArtifactPlace[] {
  return marks.map((mark) => ({
    place: placePath(mark).join(" › "),
    x: mark.x,
    y: mark.y,
    ...(mark.width !== undefined && mark.height !== undefined
      ? { width: mark.width, height: mark.height }
      : {}),
    ...(mark.target?.selector ? { selector: mark.target.selector } : {}),
    quote: clip(mark.quote, 300),
  }))
}

/** What the quick field needs from Annotate's selection, or nothing for a single old-style mark. */
export function selectionFields(mark: ArtifactPageMark): Partial<QuickAskMark> {
  const controls = mark.controls
  if (!controls) return {}
  const others = controls.places.slice(0, -1)
  return {
    id: controls.id,
    path: placePath(mark),
    onWiden: controls.widen,
    others: others.map((other, index) => ({
      key: String(other.place ?? `${other.x},${other.y}`),
      name: placeName(other),
      onRemove: () => controls.remove(index),
    })),
    onAddPlace: controls.add,
    ...(controls.note ? { note: controls.note } : {}),
    ...(controls.adding ? { adding: true } : {}),
    ...(controls.prefill ? { prefill: controls.prefill } : {}),
    ...(controls.showVariations && !controls.prefill && !mark.canvas
      ? { onVariation: controls.showVariations }
      : {}),
    onSending: controls.sending,
    onSettled: controls.settled,
    onClose: controls.closed,
    // The page outlines the places itself; the field draws no second box over them.
    boxes: [],
    avoid: controls.places.flatMap((place) => place.boxes ?? []),
  }
}

/** Several places go to the agent as a list; one place says it in its spot or region. */
export function placesContext(mark: ArtifactPageMark): { places?: ArtifactPlace[] } {
  const places = mark.controls?.places ?? []
  return places.length > 1 ? { places: artifactPlaces(places) } : {}
}
