// Portal slots for CodeView file headers and what stands under a line: findings and comments.

import { FileTextIcon } from "lucide-react"
import { type MutableRefObject, useState } from "react"
import { createPortal } from "react-dom"
import { EDITOR_NAMES, type Editor } from "../../core/config-values.ts"
import type { LineFinding } from "../../core/review/findings.ts"
import type { WalkFile } from "../../core/review/walkthrough.ts"
import { EditorMark } from "../files/EditorMark.tsx"
import { CommentThread, DraftThread } from "./CommentThread.tsx"
import { type FileFacts, whyOf, whyOfPart } from "./details.ts"
import { FileHeader, type ShownAt } from "./FileHeader.tsx"
import { FindingThread } from "./FindingThread.tsx"
import { type LineNote, standsOn } from "./line-notes.ts"
import { type FilePart, partAnchor, partFile } from "./parts.ts"
import type { ReadingMode } from "./ReadingControls.tsx"
import type { LineCounts } from "./ReviewWorkspace.tsx"
import type { ChoiceState } from "./useWorkspaceViewer.ts"
import type { SelectedRange, Side, Slot, Viewer } from "./workspace-model.ts"

/** The keyboard way to mark lines: a line or a range typed into the file's header (10 or 10-14). */
function LineOpener({
  path,
  onOpen,
}: {
  path: string
  onOpen: (start: number, end: number, at: { x: number; y: number }) => void
}) {
  const [line, setLine] = useState("")
  const open = (from: HTMLElement) => {
    const [a, b] = line.split(/[-–]/).map(Number)
    if (a === undefined || !Number.isInteger(a) || a < 1) return
    const end = b !== undefined && Number.isInteger(b) && b >= a ? b : a
    const box = from.getBoundingClientRect()
    onOpen(a, end, { x: box.left, y: box.bottom + 6 })
    setLine("")
  }
  return (
    <span className="rw-line-open">
      <label>
        <span className="sr-only">Ask the agent about lines of {path}</span>
        <input
          inputMode="numeric"
          placeholder="Lines"
          value={line}
          onChange={(e) => setLine(e.target.value.replace(/[^\d\s–-]/g, ""))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              open(e.currentTarget)
            }
          }}
        />
      </label>
    </span>
  )
}

type WorkspaceSlotsProps = {
  slots: readonly Slot[]
  partsById: ReadonlyMap<string, FilePart>
  facts: ReadonlyMap<string, FileFacts>
  titles: ReadonlyMap<string, string>
  notes: ReadonlyMap<string, LineNote[]>
  counts: LineCounts
  mode: ReadingMode
  rendered: boolean
  request: string
  open?: { editor: Editor; run: (path: string) => void }
  canMark: boolean
  shownOf: (path: string) => ShownAt | undefined
  /** Agents fix the change now, so an open finding is theirs. */
  fixing: boolean
  onFinding?: (f: LineFinding, kind: "adopted" | "dismissed", reason?: string) => Promise<void>
  onRemoveComment?: (id: string) => Promise<void>
  isViewed: (file: WalkFile) => boolean
  pointer: MutableRefObject<{ x: number; y: number }>
  viewer: MutableRefObject<Viewer | null>
  markLines: MutableRefObject<(item: FilePart, range: SelectedRange) => void>
  setVersionChoice: (choice: { path: string; stamp: string }) => void
  setChoice: (choice: ChoiceState) => void
  setMode: (mode: ReadingMode) => void
  setFileViewed: (file: WalkFile, on: boolean) => void
}

function SlotHeaderControls({
  item,
  f,
  props,
}: {
  item: FilePart
  f: WalkFile
  props: WorkspaceSlotsProps
}) {
  const {
    mode,
    rendered,
    request,
    open,
    canMark,
    isViewed,
    pointer,
    viewer,
    markLines,
    setVersionChoice,
    setChoice,
    setMode,
    setFileViewed,
  } = props
  return (
    <>
      {item.stamp ? (
        <button
          type="button"
          className="rw-btn quiet"
          aria-label={`Read this version of ${f.path}`}
          title={item.part?.label ?? "Read this file version"}
          onClick={() => {
            if (item.stamp) setVersionChoice({ path: f.path, stamp: item.stamp })
            setChoice({ request, path: f.path, only: true })
            setMode("file")
          }}
        >
          <FileTextIcon size={14} />
        </button>
      ) : null}
      {open !== undefined ? (
        <button
          type="button"
          className="rw-open-ed"
          title={`Open ${f.path} in ${EDITOR_NAMES[open.editor]}`}
          aria-label={`Open ${f.path} in ${EDITOR_NAMES[open.editor]}`}
          onClick={() => open.run(f.path)}
        >
          <EditorMark editor={open.editor} size={13} />
        </button>
      ) : null}
      {canMark && !rendered ? (
        <LineOpener
          path={f.path}
          onOpen={(start, end, at) => {
            pointer.current = { x: at.x - 64, y: at.y - 14 }
            const side = mode === "file" && f.status === "D" ? "deletions" : "additions"
            viewer.current?.setSelectedLines({ id: item.id, range: { start, end, side } })
            markLines.current(item, { start, end, side })
          }}
        />
      ) : null}
      {mode === "file" || item.index === 0 ? (
        <label className="rw-viewed">
          <input
            type="checkbox"
            checked={isViewed(item.file)}
            onChange={(e) => setFileViewed(item.file, e.target.checked)}
          />
          Viewed
        </label>
      ) : null}
    </>
  )
}

function renderHeaderSlot(key: string, el: HTMLElement, props: WorkspaceSlotsProps) {
  const item = props.partsById.get(key.slice(4))
  if (item === undefined) return null
  const counts = item.index === 0 ? props.counts.get(item.file.path) : undefined
  const f = { ...partFile(item), ...(item.file.additions === null ? counts : {}) }
  const reason = whyOf(item.file, props.facts.get(item.file.path), props.titles)
  const why = item.part ? whyOfPart(reason, item.part) : reason
  return createPortal(
    <FileHeader
      file={f}
      why={why}
      shown={item.index === 0 ? props.shownOf(item.file.path) : undefined}
      controls={<SlotHeaderControls item={item} f={f} props={props} />}
    />,
    el,
    key,
  )
}

function Note({ note, props }: { note: LineNote; props: WorkspaceSlotsProps }) {
  if (note.kind === "draft") return <DraftThread draft={note.draft} />
  if (note.kind === "comment")
    return (
      <CommentThread
        comment={note.comment}
        waits={note.waits}
        {...(props.onRemoveComment ? { onRemove: props.onRemoveComment } : {})}
      />
    )
  return (
    <FindingThread
      finding={note.finding}
      fixing={props.fixing}
      {...(props.onFinding !== undefined ? { onFinding: props.onFinding } : {})}
    />
  )
}

function renderLineSlot(key: string, el: HTMLElement, props: WorkspaceSlotsProps) {
  const [itemId, side, line] = JSON.parse(key) as [string, Side, number]
  const item = props.partsById.get(itemId)
  if (!item) return null
  const anchor = partAnchor(item, side === "deletions" ? "old" : "new", line)
  const here = (props.notes.get(item.file.path) ?? []).filter(
    (note) => note.line === anchor.line && note.side === anchor.side && standsOn(note, item),
  )
  return createPortal(
    here.map((note) => <Note key={note.key} note={note} props={props} />),
    el,
    key,
  )
}

export function WorkspaceSlots(props: WorkspaceSlotsProps) {
  return (
    <>
      {props.slots.map(({ key, el }) =>
        key.startsWith("hdr|") ? renderHeaderSlot(key, el, props) : renderLineSlot(key, el, props),
      )}
    </>
  )
}
