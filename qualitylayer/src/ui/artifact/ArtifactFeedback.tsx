// Pointing at a page: the hint that says how to choose a place or add one, and the chip beside selected
// words. Plain clicks, drags and selections always use the artifact itself.

import { MessageSquarePlusIcon, MousePointer2Icon } from "lucide-react"
import type { ArtifactMark } from "./ArtifactPageFrame.tsx"
import "./feedback.css"

/** Shown over the canvas while a click chooses a place; once a place is chosen it says how to add one. */
export function FeedbackHint({
  places = 0,
  adding = false,
  onCancel,
}: {
  places?: number
  /** + was pressed: the next click adds a place. */
  adding?: boolean
  /** Lets the places go; absent where the open field does that itself. */
  onCancel?: () => void
}) {
  const text =
    places === 0
      ? "Click an element or drag an area"
      : adding
        ? "Click another place to add it"
        : places === 1
          ? "Shift-click adds a place"
          : `${places} places · Shift-click adds another`
  return (
    <div className="dg-mark-hint" role="status" data-testid="artifact-feedback-hint">
      <MousePointer2Icon aria-hidden="true" />
      <span>{text}</span>
      {onCancel ? (
        <button
          type="button"
          className="dg-mark-esc"
          aria-label={places > 0 ? "Clear the selection" : "Stop choosing"}
          onClick={onCancel}
        >
          Esc
        </button>
      ) : null}
    </div>
  )
}

/** Beside words selected on the page: choosing it marks them. Copying the selection still works. */
export function SelectionChip({
  selection,
  onMark,
}: {
  selection: ArtifactMark
  onMark: (selection: ArtifactMark) => void
}) {
  const last = selection.boxes.at(-1)
  if (last === undefined) return null
  const width = typeof window === "undefined" ? 1280 : window.innerWidth
  return (
    <button
      type="button"
      className="dg-mark-chip"
      data-testid="artifact-feedback-chip"
      style={{
        left: Math.max(4, Math.min(last.x + last.width + 6, width - 112)),
        top: Math.max(4, last.y - 34),
      }}
      // Pressing the chip must not move focus or clear the page's selection before it is read.
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => onMark(selection)}
    >
      <MessageSquarePlusIcon aria-hidden="true" />
      Comment
    </button>
  )
}
