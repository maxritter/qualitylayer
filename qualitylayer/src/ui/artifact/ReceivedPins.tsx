// The comments that came with a shared page, over it in the App: numbered marks where they stand and
// a button with the whole list. Nothing here can be sent, answered or changed.

import { FilePenIcon, MessagesSquareIcon, XIcon } from "lucide-react"
import { type KeyboardEvent, useState } from "react"
import { Button } from "@/components/ui/button"
import type { SharedComment } from "../../core/share/types.ts"
import type { SharePlace } from "../api-share.ts"
import { commentPlace } from "../share-words.ts"
import type { LocatedPlace } from "./ArtifactPageFrame.tsx"
import type { ReceivedComments } from "./artifact-page-props.ts"
import {
  type FileNote,
  notesOf,
  type OpenPage,
  type ReceivedNote,
  useReceivedComments,
} from "./received-places.ts"
import "./received-pins.css"

const receivedWords = (count: number): string =>
  `${count} received ${count === 1 ? "comment" : "comments"}`

function Words({ note: { comment, gone } }: { note: ReceivedNote }) {
  const place = commentPlace(comment)
  return (
    <span className="rcv-words">
      {place ? <small>{place}</small> : null}
      {comment.remark}
      {gone ? <small>This place is no longer on the page</small> : null}
    </span>
  )
}

function Pin({
  note,
  scale,
  open,
  onToggle,
}: {
  note: ReceivedNote
  scale: number
  open: boolean
  onToggle: () => void
}) {
  if (note.at === null) return null
  const left = note.at.x * scale
  const top = note.at.y * scale
  return (
    <>
      <button
        type="button"
        className="rcv-pin"
        style={{ left: left - 10, top: top - 12 }}
        aria-label={`Received comment ${note.num}`}
        aria-expanded={open}
        onClick={onToggle}
      >
        {note.num}
      </button>
      {open ? (
        <span
          className="rcv-say"
          role="note"
          style={{ left: `clamp(8px, ${left - 246}px, calc(100% - 272px))`, top: top + 18 }}
        >
          <small>Received comment</small>
          <Words note={note} />
        </span>
      ) : null}
    </>
  )
}

function Notes({ notes, onClose }: { notes: readonly ReceivedNote[]; onClose: () => void }) {
  return (
    <section className="rcv-list" aria-label="Received comments">
      <header>
        <b>{receivedWords(notes.length)}</b>
        <Button variant="ghost" size="icon-sm" aria-label="Close the list" onClick={onClose}>
          <XIcon aria-hidden="true" />
        </Button>
      </header>
      <ol>
        {notes.map((note) => (
          <li key={note.num}>
            <i data-away={note.at === null || undefined}>{note.num}</i>
            <Words note={note} />
          </li>
        ))}
      </ol>
    </section>
  )
}

/** `open`: the number whose words are shown, `list` for all of them. */
type Open = number | "list" | null

/** Told until it is closed: what there is to know of files that came with somebody else's page. */
function FilesNote({ note: { names, words, close } }: { note: FileNote }) {
  return (
    <div className="rcv-renamed" role="note" data-testid="received-renamed">
      <FilePenIcon size={15} aria-hidden="true" />
      <span title={names.join("\n")}>{words}</span>
      <Button variant="ghost" size="icon-sm" aria-label="Close the note" onClick={close}>
        <XIcon aria-hidden="true" />
      </Button>
    </div>
  )
}

export function ReceivedPins({
  comments,
  located,
  scale,
  files = [],
}: {
  comments: readonly SharedComment[]
  located: readonly LocatedPlace[]
  scale: number
  files?: readonly FileNote[]
}) {
  const [open, setOpen] = useState<Open>(null)
  const notes = notesOf(comments, located)
  const toggle = (next: Exclude<Open, null>) => () => setOpen(open === next ? null : next)
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || open === null) return
    event.stopPropagation()
    setOpen(null)
  }
  return (
    <fieldset
      aria-label="Received comments"
      className="rcv-layer min-w-0"
      data-testid="received-pins"
      onKeyDown={onKeyDown}
    >
      {notes.map((note) => (
        <Pin
          key={note.num}
          note={note}
          scale={scale}
          open={open === note.num}
          onToggle={toggle(note.num)}
        />
      ))}
      <div className="rcv-foot">
        {files.map((note) => (
          <FilesNote key={note.id} note={note} />
        ))}
        {open === "list" ? <Notes notes={notes} onClose={() => setOpen(null)} /> : null}
        {comments.length > 0 ? (
          <button
            type="button"
            className="q-btn sm rcv-all"
            aria-expanded={open === "list"}
            onClick={toggle("list")}
          >
            <MessagesSquareIcon size={14} aria-hidden="true" />
            {receivedWords(comments.length)}
          </button>
        ) : null}
      </div>
    </fieldset>
  )
}

/** What `ArtifactPage` takes as `received`; undefined where nothing came with the page. */
export function useReceived(
  place: SharePlace | null,
  open?: OpenPage,
): ReceivedComments | undefined {
  const { comments, places, files } = useReceivedComments(place, open)
  if (comments.length === 0 && files.length === 0) return undefined
  return {
    places,
    draw: ({ located, scale }) => (
      <ReceivedPins comments={comments} located={located} scale={scale} files={files} />
    ),
  }
}
