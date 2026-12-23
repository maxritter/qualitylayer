import {
  ArrowLeftIcon,
  CircleStopIcon,
  Columns2Icon,
  FileIcon,
  ImagePlusIcon,
  LayoutGridIcon,
  LinkIcon,
  LocateFixedIcon,
  type LucideIcon,
  PlayIcon,
  PlusIcon,
  Redo2Icon,
  StickyNoteIcon,
  Undo2Icon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react"
import { useRef } from "react"
import type {
  CanvasDocument,
  CanvasOperation,
  Placement,
} from "../../../core/artifact/canvas-types.ts"
import { FieldSelect } from "../../kit/FieldSelect.tsx"
import { Hint } from "../../sidebar/Hint.tsx"
import { IconTool, ViewModes } from "./BarTools.tsx"
import type { CanvasMode } from "./DesignCanvas.tsx"
import type { useCanvasFollow } from "./use-canvas-follow.ts"

type Props = {
  mode: CanvasMode
  doc: CanvasDocument
  active: Placement
  focus?: Placement
  follow: ReturnType<typeof useCanvasFollow>
  running: boolean
  readOnly: boolean
  zoom: number
  scaleRef: { current: number }
  select: (frame: Placement) => void
  setZoom: (zoom: number) => void
  setError: (message: string) => void
  note: boolean
  setNote: (open: boolean) => void
  send: (operation: CanvasOperation) => void
  back: () => void
  switchMode: (mode: CanvasMode) => void
  /** Asks the agent for one more variation; absent while the empty place beside the page offers it. */
  onNew?: (anchor: DOMRect) => void
}

const MODES: readonly { value: CanvasMode; label: string; Icon: LucideIcon }[] = [
  { value: "design", label: "Side by side", Icon: Columns2Icon },
  { value: "preview", label: "Preview", Icon: PlayIcon },
  { value: "map", label: "Screen map", Icon: LayoutGridIcon },
  { value: "links", label: "Links", Icon: LinkIcon },
]

function ZoomTools({
  zoom,
  onOut,
  onFit,
  onIn,
}: {
  zoom: number
  onOut: () => void
  onFit: () => void
  onIn: () => void
}) {
  return (
    <fieldset className="av-set" aria-label="Zoom">
      <IconTool label="Zoom out" Icon={ZoomOutIcon} onClick={onOut} />
      <Hint label="Fit the width">
        <button type="button" className="av-pct" onClick={onFit}>
          {zoom ? `${Math.round(zoom * 100)}%` : "Fit"}
        </button>
      </Hint>
      <IconTool label="Zoom in" Icon={ZoomInIcon} onClick={onIn} />
    </fieldset>
  )
}

const IMAGE_MAX_BYTES = 1_400_000

function EditTools({
  doc,
  page,
  note,
  setNote,
  setError,
  send,
}: Pick<Props, "doc" | "note" | "setNote" | "setError" | "send"> & { page: string }) {
  const input = useRef<HTMLInputElement>(null)
  const addPicture = (image: File) => {
    if (image.size > IMAGE_MAX_BYTES) {
      setError("Choose an image under 1.4 MB.")
      return
    }
    const reader = new FileReader()
    reader.onload = () =>
      send({ kind: "note", text: image.name, image: String(reader.result), page })
    reader.readAsDataURL(image)
  }
  return (
    <fieldset className="av-set" aria-label="Edit the canvas">
      <IconTool
        label="Add note"
        Icon={StickyNoteIcon}
        aria-pressed={note}
        onClick={() => setNote(!note)}
      />
      <IconTool
        label="Add reference image"
        Icon={ImagePlusIcon}
        onClick={() => input.current?.click()}
      />
      <input
        hidden
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const image = e.target.files?.[0]
          e.target.value = ""
          if (image) addPicture(image)
        }}
      />
      <IconTool
        label="Undo"
        Icon={Undo2Icon}
        disabled={!doc.canUndo}
        onClick={() => send({ kind: "undoLast" })}
      />
      <IconTool
        label="Redo"
        Icon={Redo2Icon}
        disabled={!doc.canRedo}
        onClick={() => send({ kind: "redoLast" })}
      />
    </fieldset>
  )
}

/** The pages that hold views. One page is no choice, so nothing shows for it. */
function CanvasPages({ doc, active, select }: Pick<Props, "doc" | "active" | "select">) {
  const pages = doc.pages.filter((page) => doc.frames.some((f) => f.page === page))
  if (pages.length < 2) return null
  return (
    <div className="av-page-pick">
      <FieldSelect
        label="Canvas page"
        icon={<FileIcon aria-hidden="true" />}
        value={active.page}
        options={pages.map((page) => ({ value: page, label: page }))}
        onChange={(page) => {
          const first = doc.frames.find((f) => f.page === page)
          if (first) select(first)
        }}
      />
    </div>
  )
}

function FollowAgent({ follow }: Pick<Props, "follow">) {
  const Icon = follow.following ? CircleStopIcon : LocateFixedIcon
  return (
    <button
      type="button"
      aria-pressed={follow.following}
      onClick={follow.following ? follow.cancel : follow.start}
    >
      <Icon aria-hidden="true" />
      {follow.following ? "Stop following" : "Follow agent"}
    </button>
  )
}

export function CanvasToolbar(props: Props) {
  const { mode, doc, active, focus, readOnly, zoom, scaleRef, setZoom, send } = props
  const isMap = mode === "map" || mode === "links"
  const preview = mode === "preview"
  return (
    <div className="av-bar-room">
      <div className="av-tools">
        {focus ? (
          <button type="button" onClick={props.back}>
            <ArrowLeftIcon aria-hidden="true" />
            Back to map
          </button>
        ) : null}
        <ViewModes label="Canvas view" value={mode} modes={MODES} onChange={props.switchMode} />
        {isMap ? null : <CanvasPages doc={doc} active={active} select={props.select} />}
        {props.onNew && mode === "design" ? (
          <button
            type="button"
            title="Ask the agent for another version of the selected view"
            onClick={(e) => props.onNew?.(e.currentTarget.getBoundingClientRect())}
          >
            <PlusIcon aria-hidden="true" />
            New variation
          </button>
        ) : null}
        {props.running && !preview ? <FollowAgent follow={props.follow} /> : null}
        <span className="av-space" />
        {focus && !readOnly ? (
          <button
            type="button"
            onClick={() =>
              send({ kind: "place", from: focus.id, section: focus.section, state: focus.state })
            }
          >
            <PlusIcon aria-hidden="true" />
            Add to canvas
          </button>
        ) : null}
        {isMap ? null : (
          <>
            {readOnly || preview ? null : <EditTools {...props} page={active.page} />}
            <ZoomTools
              zoom={zoom}
              onOut={() => setZoom(Math.max(0.02, scaleRef.current / 1.25))}
              onFit={() => setZoom(0)}
              onIn={() => setZoom(Math.min(2, scaleRef.current * 1.25))}
            />
          </>
        )}
      </div>
    </div>
  )
}
