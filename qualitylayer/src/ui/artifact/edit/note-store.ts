// The comments its agent has not got yet, by the page they stand on. They outlive the viewer, and loading
// the App again: whoever comes back finds them where they were. What Done sent may still wait in the App
// behind the agent's work; until the agent has it, it is the page's own and can be taken back.

import { useCallback, useSyncExternalStore } from "react"
import { takeBack } from "../../agent-window/conversation/draft-queue.ts"
import type { ArtifactWhere } from "../../api.ts"
import { store, stored } from "../../stored-files.ts"
import { type EditNote, withNote } from "./edit-notes.ts"

const NONE: readonly EditNote[] = []
const STORED = "qualitylayer-notes:"
const kept = new Map(stored<readonly EditNote[]>(STORED))
/** The message of a page that waits in the App, by its id. */
const queued = new Map<string, string>()
const listeners = new Set<() => void>()

export const pageKey = ({ scope, id }: ArtifactWhere, file: string | null) =>
  `${scope}:${id}:${file ?? ""}`

function put(page: string, notes: readonly EditNote[]) {
  if (notes.length === 0) kept.delete(page)
  else kept.set(page, notes)
  store(`${STORED}${page}`, kept.get(page))
  for (const listen of listeners) listen()
}

const listen = (heard: () => void) => {
  listeners.add(heard)
  return () => {
    listeners.delete(heard)
  }
}

/** Done sent these comments: they leave the page once its agent has them. True when it got them. */
export async function sentNotes(
  page: string,
  notes: readonly EditNote[],
  { id, received }: { id: string; received?: Promise<boolean> | undefined },
): Promise<boolean> {
  if (received) {
    queued.set(page, id)
    put(page, kept.get(page) ?? NONE)
    const got = await received
    if (queued.get(page) === id) queued.delete(page)
    if (!got) {
      put(page, kept.get(page) ?? NONE)
      return false
    }
  }
  put(
    page,
    (kept.get(page) ?? NONE).filter((note) => !notes.includes(note)),
  )
  return true
}

/** Edit opens with everything its agent has not got: a message that still waits is taken back first. */
export function reopened(page: string, open: () => void): void {
  const id = queued.get(page)
  if (id === undefined) open()
  else void takeBack(id).then(open)
}

export type NoteStore = {
  /** Done sent them, and they wait for the agent. */
  queued: boolean
  notes: readonly EditNote[]
  /** The comments as they are at this moment, also right after `save`. */
  now: () => readonly EditNote[]
  save: (note: EditNote) => void
  remove: (id: string) => void
  clear: () => void
}

export function useEditNotes(page: string): NoteStore {
  const now = useCallback(() => kept.get(page) ?? NONE, [page])
  const notes = useSyncExternalStore(listen, now, () => NONE)
  const waits = useSyncExternalStore(
    listen,
    () => queued.has(page),
    () => false,
  )
  const save = useCallback((note: EditNote) => put(page, withNote(now(), note)), [page, now])
  const remove = useCallback(
    (id: string) =>
      put(
        page,
        now().filter((note) => note.id !== id),
      ),
    [page, now],
  )
  const clear = useCallback(() => put(page, NONE), [page])
  return { queued: waits, notes, now, save, remove, clear }
}
