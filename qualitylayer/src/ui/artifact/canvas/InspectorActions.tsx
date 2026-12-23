// What a person does with the selected view: ask about it, use it in the Plan, or vary it.

import {
  CheckIcon,
  CopyPlusIcon,
  FrameIcon,
  ListPlusIcon,
  MessageSquarePlusIcon,
  StickyNoteIcon,
  XIcon,
} from "lucide-react"
import { useState } from "react"
import type { CanvasRequest } from "../../../core/artifact/canvas-assignment-types.ts"
import type { CanvasDocument, Placement } from "../../../core/artifact/canvas-types.ts"
import { viewLabel } from "./canvas-view.ts"
import { InspectorRow } from "./InspectorParts.tsx"

export type AskCanvas = (text: string, anchor: DOMRect, base?: Placement) => void
type Targets = CanvasRequest["targets"]

/** The most views and elements one request carries. */
const MAX_TARGETS = 7

function targetName(doc: CanvasDocument, target: Targets[number]) {
  const frame = doc.frames.find((f) => f.id === target.frame)
  const screens = doc.variations.find((v) => v.id === target.source)?.screens ?? doc.screens
  const item = screens.flatMap((s) => s.elements).find((e) => e.id === target.element)
  return viewLabel(frame ?? { name: "Missing view" }, item?.text)
}

/** The views and elements the next request carries, each removable. */
function RequestChips({
  doc,
  targets,
  remove,
}: {
  doc: CanvasDocument
  targets: Targets
  remove: (index: number) => void
}) {
  if (!targets.length) return null
  return (
    <div className="av-chips">
      {targets.map((target, index) => {
        const name = targetName(doc, target)
        return (
          <button
            type="button"
            className="av-chip"
            aria-label={`Remove from request ${name}`}
            title={name}
            key={target.frame + target.element}
            onClick={() => remove(index)}
          >
            <span>{name}</span>
            <XIcon aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )
}

/** A picture has nothing to edit: the person picks the view the agent starts from. */
function StartingView({
  views,
  ask,
  close,
}: {
  views: Placement[]
  ask: AskCanvas
  close: () => void
}) {
  return (
    <div className="av-choose">
      <h4>Choose a starting view</h4>
      {views.map((row) => (
        <InspectorRow
          key={row.id}
          Icon={FrameIcon}
          onClick={(e) => {
            close()
            ask(
              `Create a variation from ${row.name} using the attached reference. Keep the original unchanged.`,
              e.currentTarget.getBoundingClientRect(),
              row,
            )
          }}
        >
          Start from {viewLabel(row)}
        </InspectorRow>
      ))}
      <button type="button" className="q-btn sm" onClick={close}>
        Cancel
      </button>
    </div>
  )
}

function askLabel(frame: Placement, element: string | undefined) {
  if (frame.image) return "Request a draft"
  if (frame.note) return "Ask about note"
  return element === undefined ? "Ask for a change" : "Ask about selection"
}

export function AskAbout({
  frame,
  doc,
  element,
  targets,
  ask,
  quiet = false,
  removeTarget,
}: {
  /** Another action leads: this one steps back. */
  quiet?: boolean
  frame: Placement
  doc: CanvasDocument
  /** The chosen element's words. */
  element: string | undefined
  targets: Targets
  ask: AskCanvas
  removeTarget: (index: number) => void
}) {
  const [choosing, setChoosing] = useState(false)
  if (choosing)
    return (
      <StartingView
        views={doc.frames.filter((row) => !row.note)}
        ask={ask}
        close={() => setChoosing(false)}
      />
    )
  return (
    <>
      <RequestChips doc={doc} targets={targets} remove={removeTarget} />
      <button
        type="button"
        className={quiet ? "q-btn" : "q-btn primary"}
        onClick={(e) =>
          frame.image
            ? setChoosing(true)
            : // The request itself carries the exact view, control and revisions (`CanvasRequest`).
              ask(
                frame.note
                  ? `Create a separate draft from this reference · ${frame.note}`
                  : viewLabel(frame, element),
                e.currentTarget.getBoundingClientRect(),
              )
        }
      >
        <MessageSquarePlusIcon aria-hidden="true" />
        {askLabel(frame, element)}
      </button>
    </>
  )
}

/** Adds the selection to the next request, so one question covers several views. */
export function IncludeInRequest({
  targets,
  frame,
  element,
  attach,
}: {
  targets: Targets
  frame: string
  element: string | undefined
  attach: () => void
}) {
  const included = targets.some((t) => t.frame === frame && t.element === element)
  return (
    <InspectorRow
      Icon={ListPlusIcon}
      disabled={targets.length >= MAX_TARGETS || included}
      title="Ask about several views or elements at once"
      onClick={attach}
    >
      Include in request
    </InspectorRow>
  )
}

/** Ends the comparison: the variation takes the page's place. */
export function UseThisVersion({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="q-btn primary"
      title="Make this variation the page. Undo brings the page back."
      onClick={onClick}
    >
      <CheckIcon aria-hidden="true" />
      Use this version
    </button>
  )
}

export function VariationButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="q-btn"
      aria-label="Create variation"
      title="Create variation: a copy you change on its own"
      onClick={onClick}
    >
      <CopyPlusIcon aria-hidden="true" />
      Variation
    </button>
  )
}

/** The icon beside a view's name: a reference on the canvas, or a view of the design. */
export const viewIcon = (frame: Placement) => (frame.note ? StickyNoteIcon : FrameIcon)
