// Comments made while a page is edited: a click on anything that is no text opens the quick field there,
// and its words stay on the page until Done. Words still in the open field are never lost: another place,
// a text or Done keeps them as the comment they are about.

import { useMemo, useRef, useState } from "react"
import type { ArtifactRect } from "../../../core/artifact/format.ts"
import { dropDraft, type NoteField, takeDraft, useHasDraft } from "../../quick-ask/store.ts"
import type { ArtifactMark, LocatedPlace } from "../ArtifactPageFrame.tsx"
import type { ArtifactMarkControls, useArtifactSelection } from "../use-artifact-selection.ts"
import {
  boxOfMark,
  type EditNote,
  type NoteWords,
  noteAt,
  notePins,
  notePlaces,
} from "./edit-notes.ts"
import { useEditNotes } from "./note-store.ts"

type Open = { places: readonly ArtifactMark[]; was: EditNote | undefined }

export type EditComments = ReturnType<typeof useEditComments>

type Store = ReturnType<typeof useEditNotes>

/** The open field: which places it stands on, and how its words become the comment about them. */
function useOpenField({ save, remove }: Store, close: () => void) {
  const open = useRef<Open | null>(null)
  const hasDraft = useHasDraft()
  /** A new comment is being written: Done would take it too. */
  const writing = hasDraft && open.current !== null && open.current.was === undefined
  const keep = (words: NoteWords) => {
    const at = open.current
    if (at === null) return
    const { id = crypto.randomUUID(), places = at.places } = at.was ?? {}
    save({ ...words, id, places })
    open.current = null
    dropDraft()
  }
  /** The words in the open field become the comment they are about. */
  const keepOpen = () => {
    const words = open.current === null ? null : takeDraft()
    if (words !== null) keep({ ...words, variation: words.variation === true })
    open.current = null
  }
  const shut = () => {
    open.current = null
    dropDraft()
    close()
  }
  const noteField = (was: EditNote | undefined): NoteField => {
    const save = (words: NoteWords) => {
      keep(words)
      shut()
    }
    if (was === undefined) return { save }
    const drop = () => {
      remove(was.id)
      shut()
    }
    return { save, was, remove: drop }
  }
  return { open, writing, keepOpen, shut, noteField }
}

export function useEditComments({
  page,
  selection,
  show,
  close,
}: {
  /** Which page they stand on, the same whenever it is opened again. */
  page: string
  selection: ReturnType<typeof useArtifactSelection>
  /** Opens the field at the last place, with what it can do there. */
  show: (last: ArtifactMark, places: ArtifactMark[], id: string) => void
  /** Closes the field. */
  close: () => void
}) {
  const store = useEditNotes(page)
  const { notes, now } = store
  const [located, setLocated] = useState<readonly LocatedPlace[]>([])
  const { open, writing, keepOpen, shut, noteField } = useOpenField(store, close)
  const at = (box: ArtifactRect) => noteAt(now(), located, box)

  return {
    count: notes.length + (writing ? 1 : 0),
    now,
    queued: store.queued,
    /** All of them, and the words in the open field, as if they were never written. */
    discard: () => {
      if (open.current !== null) shut()
      store.clear()
    },
    /** For the frame: the places to find again, and where it found them. */
    places: useMemo(() => notePlaces(notes), [notes]),
    onLocated: setLocated,
    pins: useMemo(() => notePins(notes, located), [notes, located]),
    at,
    /** A place was chosen on the page, or one that is chosen moved. */
    choose: (said: ArtifactMark) => {
      const another = said.replace === undefined && !said.add && !selection.adding
      if (another) keepOpen()
      const { places, id } = selection.receive(said)
      const last = places.at(-1)
      if (last) show(last, places, id)
    },
    /** What the open field can do for the places, beside what it always can. */
    controls: (places: ArtifactMark[], base: ArtifactMarkControls): ArtifactMarkControls => {
      const [only] = places
      const was = places.length === 1 && only ? at(boxOfMark(only)) : undefined
      open.current = { places, was }
      const closed = () => {
        open.current = null
        base.closed()
      }
      const field = { ...base, closed, note: noteField(was) }
      return was === undefined ? field : { ...field, widen: undefined, add: undefined }
    },
    /** Before Done, and before a text is typed in: nothing stays in an open field. */
    settle: () => {
      if (open.current !== null) {
        keepOpen()
        shut()
      }
      return true
    },
  }
}
