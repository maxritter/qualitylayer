// What is inside the selected view: its elements, the one being edited, and the views stacked with it.

import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  ArrowUpRightIcon,
  BringToFrontIcon,
  FrameIcon,
  HeadingIcon,
  LinkIcon,
  type LucideIcon,
  SendToBackIcon,
  SquareMousePointerIcon,
  StickyNoteIcon,
  TypeIcon,
} from "lucide-react"
import { useState } from "react"
import type { CanvasElement } from "../../../core/artifact/canvas-source.ts"
import type {
  CanvasDocument,
  CanvasOperation,
  Placement,
} from "../../../core/artifact/canvas-types.ts"
import { FieldSelect } from "../../kit/FieldSelect.tsx"
import { Disclosure } from "../../kit/Fold.tsx"
import { Segmented } from "../../Segmented.tsx"
import { viewLabel } from "./canvas-view.ts"
import { InspectorGroup, InspectorRow } from "./InspectorParts.tsx"

type Send = (op: CanvasOperation) => void

/** More elements than this fold behind "Show all". */
const FIRST_ELEMENTS = 8
/** A select needs a value for "No link"; no view has this id. */
const NO_LINK = "none"

const ALIGNMENTS = [
  { id: "left", label: "Left", icon: <AlignLeftIcon /> },
  { id: "center", label: "Center", icon: <AlignCenterIcon /> },
  { id: "right", label: "Right", icon: <AlignRightIcon /> },
]

function elementKind(tag: string): { name: string; Icon: LucideIcon } {
  if (/^h[1-6]$/.test(tag)) return { name: "Heading", Icon: HeadingIcon }
  if (tag === "a") return { name: "Link", Icon: LinkIcon }
  if (tag === "button") return { name: "Button", Icon: SquareMousePointerIcon }
  return { name: "Text", Icon: TypeIcon }
}

/** "2 of 3" for each element whose words another one shares; words said once have none. */
function positions(elements: readonly CanvasElement[]) {
  const groups = new Map<string, CanvasElement[]>()
  for (const entry of elements) groups.set(entry.text, [...(groups.get(entry.text) ?? []), entry])
  return (entry: CanvasElement) => {
    const same = groups.get(entry.text) ?? []
    return same.length > 1 ? `${same.indexOf(entry) + 1} of ${same.length}` : ""
  }
}

export function ElementList({
  elements,
  selected,
  choose,
}: {
  elements: CanvasElement[]
  selected?: string
  choose: (key: string) => void
}) {
  const [all, showAll] = useState(false)
  const position = positions(elements)
  const chosen = elements.findIndex((e) => e.id === selected)
  const folded = !all && elements.length > FIRST_ELEMENTS && chosen < FIRST_ELEMENTS
  return (
    <Disclosure open className="av-fold" head="Elements" count={elements.length}>
      {(folded ? elements.slice(0, FIRST_ELEMENTS) : elements).map((e) => {
        const at = position(e)
        return (
          <InspectorRow
            key={e.id}
            Icon={elementKind(e.tag).Icon}
            aria-pressed={e.id === selected}
            title={e.text}
            end={at || undefined}
            onClick={() => choose(e.id)}
          >
            {e.text}
          </InspectorRow>
        )
      })}
      {folded ? (
        <button type="button" className="av-more" onClick={() => showAll(true)}>
          Show all {elements.length}
        </button>
      ) : null}
    </Disclosure>
  )
}

export function LayerList({
  doc,
  frame,
  readOnly,
  send,
  selectFrame,
}: {
  doc: CanvasDocument
  frame: Placement
  readOnly: boolean
  send: Send
  selectFrame: (frame: Placement) => void
}) {
  const layers = doc.frames.filter((row) => row.page === frame.page).reverse()
  return (
    <Disclosure className="av-fold" head="Layers" count={layers.length}>
      {layers.map((row) => (
        <InspectorRow
          key={row.id}
          Icon={row.note ? StickyNoteIcon : FrameIcon}
          aria-pressed={frame.id === row.id}
          title={viewLabel(row)}
          onClick={() => selectFrame(row)}
        >
          {viewLabel(row)}
        </InspectorRow>
      ))}
      {readOnly ? null : (
        <div className="av-pair">
          <button
            type="button"
            className="q-btn sm"
            aria-label="Bring to front"
            title="Bring to front"
            onClick={() => send({ kind: "order", frame: frame.id, direction: "front" })}
          >
            <BringToFrontIcon aria-hidden="true" />
            Front
          </button>
          <button
            type="button"
            className="q-btn sm"
            aria-label="Send to back"
            title="Send to back"
            onClick={() => send({ kind: "order", frame: frame.id, direction: "back" })}
          >
            <SendToBackIcon aria-hidden="true" />
            Back
          </button>
        </div>
      )}
    </Disclosure>
  )
}

function ElementText({
  element,
  frame,
  locked,
  send,
}: {
  element: CanvasElement
  frame: Placement
  locked: boolean
  send: Send
}) {
  const [text, setText] = useState(element.text)
  const changed = text !== element.text && text.trim() !== ""
  return (
    <>
      <label className="av-field">
        Selected text
        <textarea
          rows={Math.min(7, Math.max(1, Math.ceil(text.length / 29)))}
          maxLength={500}
          value={text}
          readOnly={locked}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      {locked ? <p>Open the source or ask the agent to create a draft.</p> : null}
      {changed && !locked ? (
        <button
          type="button"
          className="q-btn sm primary"
          onClick={() => send({ kind: "edit", frame: frame.id, element: element.id, text })}
        >
          Apply text
        </button>
      ) : null}
    </>
  )
}

function ElementStyle({
  style,
}: {
  style: (property: "text-align" | "margin-top", value: string) => void
}) {
  const [align, setAlign] = useState("")
  return (
    <div className="av-pair">
      <div className="av-field">
        Alignment
        <Segmented
          size="sm"
          iconOnly
          label="Alignment"
          value={align}
          options={ALIGNMENTS}
          onChange={(value) => {
            setAlign(value)
            style("text-align", value)
          }}
        />
      </div>
      <label className="av-field">
        Space above
        <input
          aria-label="Space above in pixels"
          type="number"
          placeholder="px"
          min={0}
          max={200}
          onBlur={(e) => {
            if (e.target.value) style("margin-top", `${e.target.value}px`)
          }}
        />
      </label>
    </div>
  )
}

/** The element chosen on the view or in the list: its words, its place and where a click leads. */
export function ElementEditor({
  element,
  frame,
  doc,
  send,
  readOnly,
  go,
}: {
  element: CanvasElement
  frame: Placement
  doc: CanvasDocument
  send: Send
  readOnly: boolean
  go: (frame: Placement) => void
}) {
  const link = doc.links.find((l) => l.frame === frame.id && l.element === element.id)
  const dest = doc.frames.find((f) => f.id === link?.target)
  const others = doc.frames.filter((f) => f.id !== frame.id && !f.note)
  const locked = readOnly || !element.editable
  return (
    <InspectorGroup title={elementKind(element.tag).name}>
      <ElementText element={element} frame={frame} locked={locked} send={send} />
      {locked ? null : (
        <ElementStyle
          style={(property, value) =>
            send({ kind: "style", frame: frame.id, element: element.id, property, value })
          }
        />
      )}
      {others.length ? (
        <div className="av-field">
          Prototype link
          <FieldSelect
            label="Prototype link"
            icon={<LinkIcon aria-hidden="true" />}
            value={dest?.id ?? NO_LINK}
            disabled={readOnly}
            options={[
              { value: NO_LINK, label: "No link" },
              ...others.map((f) => ({
                value: f.id,
                label: f.state || f.section ? viewLabel(f) : `${f.name} · ${f.page}`,
              })),
            ]}
            onChange={(id) =>
              send({
                kind: "link",
                frame: frame.id,
                element: element.id,
                target: id === NO_LINK ? "" : id,
              })
            }
          />
        </div>
      ) : null}
      {dest ? (
        <InspectorRow Icon={ArrowUpRightIcon} onClick={() => go(dest)}>
          Go to {dest.name}
        </InspectorRow>
      ) : null}
    </InspectorGroup>
  )
}
