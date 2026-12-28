// What the person says while they edit a stop's page. At a stop that takes a decision each comment is kept
// at once and goes back with it; at the Plan the comments wait on the page until Done takes them to its
// planner together with the edits. Words still in the open field are never lost: Done keeps them first.

import { useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import type { ArtifactRect } from "../../../core/artifact/format.ts"
import type { PageChange } from "../../../core/artifact/page-changes.ts"
import type { ArtifactMark, LocatedPlace } from "../../artifact/ArtifactPageFrame.tsx"
import {
  boxOfMark,
  type EditNote,
  type NoteWords,
  noteAt,
  notePins,
  notePlaces,
  saidWith,
} from "../../artifact/edit/edit-notes.ts"
import { sentNotes, useEditNotes } from "../../artifact/edit/note-store.ts"
import { PREVIEW_SURFACE } from "../../artifact/use-preview-ask.ts"
import {
  closeQuickAskOn,
  dropDraft,
  type NoteField,
  takeDraft,
  useHasDraft,
} from "../../quick-ask/store.ts"
import type { EditTold } from "./edit-told.ts"
import type { KeepComment } from "./use-page-ask.ts"

/** The words of a comment as they are kept, a new one or the one that stood there. */
const noteOf = (words: NoteWords, { places, was }: Pick<Open, "places" | "was">): EditNote => ({
  ...words,
  id: was?.id ?? crypto.randomUUID(),
  places: was?.places ?? places,
})

const reasonOf = (cause: unknown) =>
  cause instanceof Error ? cause.message : "The comment was not kept."

/** A new comment counts from its first word on. */
const newlyOpen = (writing: boolean, at: Open | null) =>
  writing && at !== null && at.was === undefined ? 1 : 0

type Open = { mark: ArtifactMark; places: readonly ArtifactMark[]; was: EditNote | undefined }

const WORDS_ONLY = "A comment here holds words only. Remove the file, or ask now."

/** The comments on their way to the stop, by their id: whoever asks again waits for the same one. */
const underWay = new Map<string, Promise<boolean>>()

/**
 * Hands comments over to the stop, where they wait for the decision. Each stays on the page until the
 * stop has it, so one that fails is still there.
 */
function useHandOver(
  keep: KeepComment | undefined,
  { now, save, remove }: ReturnType<typeof useEditNotes>,
) {
  const tryOnce = async (note: EditNote, to: KeepComment): Promise<boolean> => {
    try {
      const mark = note.places.at(-1)
      await (mark && to(saidWith(note), mark))
      remove(note.id)
      return true
    } catch (cause) {
      toast.error(reasonOf(cause))
      return false
    } finally {
      underWay.delete(note.id)
    }
  }
  return {
    give: (note: EditNote) => {
      if (underWay.has(note.id)) return
      save(note)
      if (keep !== undefined) underWay.set(note.id, tryOnce(note, keep))
    },
    /** Whether every comment that is on its way arrives. */
    arrived: async () =>
      (await Promise.all(now().map(({ id }) => underWay.get(id) ?? true))).every(Boolean),
  }
}

/** The comment that is being written, and how all of them end: kept with Done, let go with Cancel. */
function useOpenComment(keep: KeepComment | undefined, kept: ReturnType<typeof useEditNotes>) {
  const { now, clear } = kept
  const { give, arrived } = useHandOver(keep, kept)
  const open = useRef<Open | null>(null)

  const shut = () => {
    open.current = null
    dropDraft()
    closeQuickAskOn(PREVIEW_SURFACE)
  }
  /** Before Done: the words in the open field and what did not arrive before go first. */
  const settle = async (): Promise<boolean> => {
    const at = open.current
    const words = at === null ? null : takeDraft()
    if (keep !== undefined && words !== null && words.files.length > 0) {
      toast.error(WORDS_ONLY)
      return false
    }
    const before = keep === undefined ? [] : now().filter(({ id }) => id !== at?.was?.id)
    if (at !== null && words !== null)
      give(noteOf({ ...words, variation: words.variation === true }, at))
    if (at !== null) shut()
    before.forEach(give)
    return arrived()
  }
  /** What was handed over before is with the stop already; nothing else of this time is kept. */
  const discard = async () => {
    if (open.current !== null) shut()
    await arrived()
    clear()
  }
  return { open, give, shut, settle, discard }
}

export function useStopNotes({
  page,
  keep,
  edit,
}: {
  /** The page they stand on, the same whenever it is opened again. */
  page: string
  /** Set where a comment waits for the decision instead of for Done. */
  keep: KeepComment | undefined
  edit: EditTold | undefined
}) {
  const kept = useEditNotes(page)
  const { notes, now, remove } = kept
  const { open, give, shut, settle, discard } = useOpenComment(keep, kept)
  const [located, setLocated] = useState<readonly LocatedPlace[]>([])
  const writing = useHasDraft()

  /** What the field at these places does, beside what it always can. */
  const field = (mark: ArtifactMark, places: readonly ArtifactMark[]): NoteField => {
    // One on its way is as good as with the stop: what is said here now is another comment.
    const settled = now().filter(({ id }) => !underWay.has(id))
    const was = places.length === 1 ? noteAt(settled, located, boxOfMark(mark)) : undefined
    const at = { mark, places, was }
    open.current = at
    return {
      wordsOnly: keep !== undefined,
      save: (words) => {
        give(noteOf(words, at))
        shut()
      },
      ...(was === undefined
        ? {}
        : {
            was,
            remove: () => {
              remove(was.id)
              shut()
            },
          }),
    }
  }
  const deliver = async (changes: readonly PageChange[], withComments: boolean) => {
    const said = withComments ? now() : []
    const sent = (await edit?.(changes, said)) ?? null
    const { id = "", received } = sent ?? {}
    const arrived = sentNotes(page, said, { id, received })
    if (received === undefined) await arrived
    return sent
  }
  return {
    count: notes.length + newlyOpen(writing, open.current),
    queued: kept.queued,
    places: useMemo(() => notePlaces(notes), [notes]),
    pins: useMemo(() => notePins(notes, located), [notes, located]),
    onLocated: setLocated,
    field,
    deliver: edit === undefined ? undefined : deliver,
    /** For the page's editor: comments are finished and taken back together with the edits. */
    comments: { settle, waiting: () => now().length > 0, discard },
    /** A comment stands on this place already. */
    toldAt: (box: ArtifactRect | undefined) =>
      box !== undefined && noteAt(notes, located, box) !== undefined,
  }
}

export type StopNotes = ReturnType<typeof useStopNotes>
