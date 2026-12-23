// Adjusting the selected view: its name, size, theme, page and group, and how several line up.

import {
  AlignStartHorizontalIcon,
  AlignStartVerticalIcon,
  MoonIcon,
  Redo2Icon,
  SunIcon,
  Undo2Icon,
} from "lucide-react"
import type {
  CanvasDocument,
  CanvasOperation,
  Placement,
} from "../../../core/artifact/canvas-types.ts"
import { Disclosure } from "../../kit/Fold.tsx"
import { Segmented } from "../../Segmented.tsx"

type Send = (op: CanvasOperation) => void

/** Opened once, the fold stays open for the next views the person selects. */
let adjustOpen = false

const THEMES: { id: "light" | "dark"; label: string; icon: React.ReactNode }[] = [
  { id: "light", label: "Light", icon: <SunIcon /> },
  { id: "dark", label: "Dark", icon: <MoonIcon /> },
]

/** A text field that saves what changed when the person leaves it or presses Enter. */
function SavedField({
  label,
  value,
  save,
  ...input
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onBlur"> & {
  label: string
  value: string | number
  save: (value: string) => void
}) {
  return (
    <label className="av-field">
      {label}
      <input
        key={value}
        defaultValue={value}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur()
        }}
        onBlur={(e) => {
          if (e.target.value !== String(value)) save(e.target.value)
        }}
        {...input}
      />
    </label>
  )
}

function AlignViews({ frames, send }: { frames: string[]; send: Send }) {
  return (
    <div className="av-pair">
      <button
        type="button"
        className="q-btn sm"
        onClick={() => send({ kind: "align", edge: "left", frames })}
      >
        <AlignStartVerticalIcon aria-hidden="true" />
        Align left
      </button>
      <button
        type="button"
        className="q-btn sm"
        onClick={() => send({ kind: "align", edge: "top", frames })}
      >
        <AlignStartHorizontalIcon aria-hidden="true" />
        Align top
      </button>
    </div>
  )
}

/** A variation keeps its own edits; the original's are the toolbar's Undo. */
export function VariationEdits({
  variation,
  frame,
  send,
}: {
  variation: CanvasDocument["variations"][number]
  frame: Placement
  send: Send
}) {
  if (!variation.canUndo && !variation.canRedo) return null
  return (
    <section className="av-group av-pair" aria-label="Edits">
      <button
        type="button"
        className="q-btn sm"
        disabled={!variation.canUndo}
        onClick={() => send({ kind: "undoEdit", frame: frame.id })}
      >
        <Undo2Icon aria-hidden="true" />
        Undo edit
      </button>
      <button
        type="button"
        className="q-btn sm"
        disabled={!variation.canRedo}
        onClick={() => send({ kind: "redoEdit", frame: frame.id })}
      >
        <Redo2Icon aria-hidden="true" />
        Redo edit
      </button>
    </section>
  )
}

export function AdjustView({
  frame: f,
  pages,
  selection,
  send,
}: {
  frame: Placement
  pages: readonly string[]
  selection: string[]
  send: Send
}) {
  const resize = (size: { width?: number; height?: number }) =>
    send({ kind: "resize", frame: f.id, width: f.width, height: f.height, ...size })
  return (
    <section className="av-group av-folds" aria-label="Adjust">
      <Disclosure
        className="av-fold av-adjust"
        head="Size, name and theme"
        open={adjustOpen}
        onToggle={(e) => {
          adjustOpen = e.currentTarget.open
        }}
      >
        {selection.length > 1 ? <AlignViews frames={selection} send={send} /> : null}
        <SavedField
          label="View name"
          value={f.name}
          maxLength={90}
          save={(value) => send({ kind: "rename", frame: f.id, value })}
        />
        <div className="av-pair">
          <SavedField
            label="Width"
            type="number"
            min={240}
            value={f.width}
            save={(value) => resize({ width: Number(value) })}
          />
          <SavedField
            label="Height"
            type="number"
            min={100}
            value={f.height}
            save={(value) => resize({ height: Number(value) })}
          />
        </div>
        <div className="av-pair">
          <SavedField
            label="Page"
            list="av-pages"
            value={f.page}
            save={(value) => send({ kind: "page", frame: f.id, value })}
          />
          <datalist id="av-pages">
            {pages.map((page) => (
              <option key={page}>{page}</option>
            ))}
          </datalist>
          <SavedField
            label="Group"
            placeholder="None"
            value={f.group ?? ""}
            save={(value) => send({ kind: "group", frame: f.id, value })}
          />
        </div>
        {f.note ? null : (
          <div className="av-field">
            Theme
            <Segmented
              size="sm"
              label="Theme"
              value={f.theme}
              options={THEMES}
              onChange={(value) => send({ kind: "theme", frame: f.id, value })}
            />
          </div>
        )}
      </Disclosure>
    </section>
  )
}
