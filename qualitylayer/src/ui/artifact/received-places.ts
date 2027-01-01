// The comments that came with a page somebody else shared, as places to find on it. They are only
// shown: nothing is sent, answered or changed, and they leave with no link of this computer.

import { useMemo } from "react"
import type { SharedComment } from "../../core/share/types.ts"
import type { SharePlace } from "../api-share.ts"
import { useShareRecord } from "../export/share-record.ts"
import { PREF, useIdSet } from "../prefs.ts"
import { besideWords } from "../share-words.ts"
import type { ArtifactPlace, LocatedPlace } from "./ArtifactPageFrame.tsx"

const keyOf = (at: number): string => `received-${at}`

/** A comment of a folder names its page; one without a name is about whichever page there is. */
export const commentsOn = (
  comments: readonly SharedComment[],
  page: string | undefined,
): readonly SharedComment[] =>
  comments.filter((comment) => [undefined, page].includes(comment.page) || page === undefined)

export const placesOf = (comments: readonly SharedComment[]): ArtifactPlace[] =>
  comments.map(({ spot, section, quote }, at) => {
    const part = spot?.section ?? section
    const words = quote ?? spot?.quote
    return {
      ...{ key: keyOf(at), y: spot?.y ?? 0 },
      ...(part ? { section: part } : {}),
      ...(spot?.target ? { target: spot.target } : {}),
      ...(words ? { quote: words } : {}),
    }
  })

export type ReceivedNote = {
  num: number
  comment: SharedComment
  /** Its upper right corner, in page pixels; null where it is not to be seen now. */
  at: { x: number; y: number } | null
  /** The page was looked at and has this place no more. */
  gone: boolean
}

/** Room for one mark beside another on the same place. */
const BESIDE = 22

export function notesOf(
  comments: readonly SharedComment[],
  located: readonly LocatedPlace[],
): ReceivedNote[] {
  const taken = new Map<string, number>()
  return comments.map((comment, index) => {
    const place = located.find(({ key }) => key === keyOf(index))
    const note = { num: index + 1, comment, gone: place?.how === "gone" }
    if (place === undefined || place.how === "gone" || place.hidden) return { ...note, at: null }
    const { x, y, width } = place.box
    const corner = `${Math.round(x + width)}:${Math.round(y)}`
    const before = taken.get(corner) ?? 0
    taken.set(corner, before + 1)
    return { ...note, at: { x: x + width - before * BESIDE, y } }
  })
}

const NONE: readonly SharedComment[] = []

/** What there is to know of the folder a page came into. */
export type FolderNote = { words: string; close: () => void }

/** Why a new version stands beside the one before it, until the person closes the note. */
function useBesideNote(place: SharePlace | null, beside: string | undefined): FolderNote | null {
  const [read, toggle] = useIdSet(PREF.fileNotesRead)
  const of = place === null ? null : JSON.stringify(place)
  const id = JSON.stringify([of, "beside", beside])
  return beside === undefined || read.has(id)
    ? null
    : { words: besideWords(beside), close: () => toggle(id) }
}

/** The page of a folder that is open, by its file name, and the version of the whole as it stands. */
export type OpenPage = { page?: string | undefined; version?: string | undefined }

export const versionOf = (
  artifact: { updated: number; revision?: string } | null | undefined,
): string | undefined => artifact?.revision ?? artifact?.updated.toString()

/** What came with this page, once it was read; `place` null where nothing is shared. */
export function useReceivedComments(
  place: SharePlace | null,
  { page, version }: OpenPage = {},
): {
  comments: readonly SharedComment[]
  places: readonly ArtifactPlace[]
  note: FolderNote | null
} {
  const record = useShareRecord(place, version)
  const all = record?.received?.comments ?? NONE
  const note = useBesideNote(place, record?.beside)
  const shown = useMemo(() => {
    const comments = all.length === 0 ? NONE : commentsOn(all, page)
    return { comments, places: placesOf(comments) }
  }, [all, page])
  return { ...shown, note }
}
