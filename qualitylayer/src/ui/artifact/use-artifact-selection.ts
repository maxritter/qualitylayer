// Annotate's select mode on an artifact page (App Model artifact-feedback, "Select precisely"): while
// Annotate is on, a click chooses the element it lands on, Shift-click (or the field's +) adds another
// place, a part of the path widens a place to it, and × drops one. The chosen places are outlined in
// the page; once the words leave they turn into numbered pins that stay until the agent's revision
// lands, then show a check and fade. What a place should become is the agent's to do; Edit changes words by hand.

import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type { NoteField, SendOutcome } from "../quick-ask/store.ts"
import type { ArtifactMark, ArtifactPinOverlay } from "./ArtifactPageFrame.tsx"

/** At most this many places at once, as the frame keeps. */
export const MOST_PLACES = 12
/** How long sent pins wait for a revision before they leave on their own. */
const PENDING_MS = 180_000
/** How long a resolved pin shows its check. */
const RESOLVED_MS = 6_000

/** What a consumer can do with the selection a mark belongs to (the field's path, +, ×, Send). */
export type ArtifactMarkControls = {
  /** The same while the places change, so an open field keeps its words. */
  id: string
  /** Every place chosen, in order; the mark itself is the last one. */
  places: readonly ArtifactMark[]
  /** Absent where there is no part around the place (+ on the States strip). */
  widen?: ((depth: number) => void) | undefined
  remove(index: number): void
  add?: (() => void) | undefined
  /** + was pressed and no new place came yet: the next click adds one. */
  adding?: boolean
  sending(): void
  settled(outcome: SendOutcome): void
  closed(): void
  prefill?: string
  /** On a page being edited: the words stay there as a comment until Done. */
  note?: NoteField
  /** Opens the variations: where a change sent as a variation lands. */
  showVariations?(): void
}

/** The places after one more mark: a new choice, an added place, or a place widened in its slot. */
export function nextPlaces(
  before: readonly ArtifactMark[],
  said: ArtifactMark,
  adding: boolean,
): ArtifactMark[] {
  if (said.replace !== undefined) {
    const at = before.findIndex((entry) => entry.place === said.replace)
    if (at === -1) return [...before]
    return before.map((entry, index) => (index === at ? said : entry))
  }
  if (said.add || adding) return before.length >= MOST_PLACES ? [...before] : [...before, said]
  return [said]
}

const overlay = (mark: ArtifactMark, num: number, kind: "select" | "pending", done = false) => ({
  num,
  kind,
  x: mark.x,
  y: mark.y,
  width: mark.width ?? 0,
  height: mark.height ?? 0,
  ...(done ? { done } : {}),
})

let sequence = 0

/** Whether a mark adds a place: one the page numbered says so itself, else + decides; a moved one never. */
function addsPlace(said: ArtifactMark, adding: boolean) {
  if (said.replace !== undefined) return false
  return said.place !== undefined ? said.add === true : adding
}

/** The places after the page's mark, and whether they start a new selection. */
function afterMark(before: readonly ArtifactMark[], said: ArtifactMark, adding: boolean) {
  // A place the page measured again (it moved) or widened keeps its slot and leaves + as it is.
  const moved = said.replace !== undefined
  const adds = addsPlace(said, adding)
  const next = nextPlaces(before, { ...said, add: adds }, false)
  return { next, moved, fresh: before.length === 0 || !(adds || moved) }
}

type Pending = { marks: ArtifactMark[]; done: boolean } | null

/** Sent places as pins until the agent's revision lands, another page shows, or they time out. */
function usePendingPins(revision: string | null, page: string | null | undefined) {
  const [pending, setPending] = useState<Pending>(null)
  // A revision landing resolves the pins: a check, then they fade with the change marks.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new source is what resolves them
  useEffect(() => {
    setPending((was) => (was && !was.done ? { ...was, done: true } : was))
  }, [revision])
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page is what drops them
  useEffect(() => {
    setPending(null)
  }, [page])
  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(() => setPending(null), pending.done ? RESOLVED_MS : PENDING_MS)
    return () => clearTimeout(timer)
  }, [pending])
  return [pending, setPending] as const
}

/** + in the field, read at once by the next mark and shown on the field. */
function useAddingFlag() {
  const adding = useRef(false)
  const [shown, setShown] = useState(false)
  const setAddingTo = useCallback((on: boolean) => {
    adding.current = on
    setShown(on)
  }, [])
  const isAdding = useCallback(() => adding.current, [])
  return { isAdding, shown, setAddingTo }
}

// Sending keeps the places (and the pointing) until the words arrive; then pointing leaves and the
// field's closing clears them. Words only staged in the agent's panel leave no pins: nothing works
// on them yet. A failed send keeps every place for Try again.
function useSending(
  now: RefObject<ArtifactMark[]>,
  setPending: Dispatch<SetStateAction<Pending>>,
  onArmed: (armed: boolean) => void,
) {
  /** Places whose words left: they wait for the agent's revision. */
  const sent = useCallback(
    (marks: ArtifactMark[]) => setPending(marks.length ? { marks, done: false } : null),
    [setPending],
  )
  const sending = useCallback(() => sent(now.current), [sent, now])
  const settled = useCallback(
    (outcome: SendOutcome) => {
      if (outcome !== "sent") setPending(null)
      if (outcome !== "failed") onArmed(false)
    },
    [onArmed, setPending],
  )
  return { sending, settled, sent }
}

export function useArtifactSelection({
  tell,
  revision,
  page,
  onArmed,
}: {
  /** Says something to the page (widen, drop, clear a place). */
  tell: (data: Record<string, unknown>) => void
  /** The page's source: a new one is the agent's revision landing. */
  revision: string | null
  /** The page of a folder artifact shown: another page's pins do not belong on it. */
  page?: string | null
  /** Turns Annotate on or off. */
  onArmed: (armed: boolean) => void
}) {
  const [places, setPlaces] = useState<ArtifactMark[]>([])
  const [pending, setPending] = usePendingPins(revision, page)
  const id = useRef("")
  const now = useRef(places)
  now.current = places
  // + in the field: the page adds the next place it hears. A place the page numbers says itself
  // whether it was added (the page skips one already chosen), so the two never disagree.
  const { isAdding, shown: addingShown, setAddingTo } = useAddingFlag()

  /** The places after the page's mark, and the selection they belong to. */
  const receive = useCallback(
    (said: ArtifactMark): { places: ArtifactMark[]; id: string } => {
      const { next, moved, fresh } = afterMark(now.current, said, isAdding())
      if (!moved) setAddingTo(false)
      if (fresh) {
        sequence += 1
        id.current = `selection-${sequence}`
      }
      now.current = next
      setPlaces(next)
      return { places: next, id: id.current }
    },
    [setAddingTo, isAdding],
  )

  const clear = useCallback(() => {
    setAddingTo(false)
    if (now.current.length === 0) return
    now.current = []
    setPlaces([])
    tell({ kind: "clear" })
  }, [tell, setAddingTo])

  const remove = useCallback(
    (index: number): ArtifactMark[] => {
      const gone = now.current[index]
      const next = now.current.filter((_, at) => at !== index)
      now.current = next
      setPlaces(next)
      if (gone?.place !== undefined) tell({ kind: "drop", place: gone.place })
      return next
    },
    [tell],
  )

  const widen = useCallback(
    (depth: number) => {
      const last = now.current.at(-1)
      if (last?.place !== undefined) tell({ kind: "widen", place: last.place, depth })
    },
    [tell],
  )

  const { sending, settled, sent } = useSending(now, setPending, onArmed)

  const pins = useMemo<ArtifactPinOverlay[]>(
    () => [
      ...(pending?.marks ?? []).map((mark, index) =>
        overlay(mark, index + 1, "pending", pending?.done),
      ),
      ...places.map((mark, index) => overlay(mark, index + 1, "select")),
    ],
    [places, pending],
  )

  return {
    places,
    id: () => id.current,
    pins,
    pending: pending !== null,
    adding: addingShown,
    receive,
    clear,
    remove,
    widen,
    add: () => {
      setAddingTo(true)
      tell({ kind: "add" })
    },
    sending,
    settled,
    sent,
  }
}
