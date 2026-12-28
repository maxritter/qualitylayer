// The way of a change from the page to its source: the page is asked for what is still being typed, then
// one change after another is made on the page the one before it left.

import { type RefObject, useCallback, useRef, useState } from "react"
import { toast } from "sonner"
import type { InlineRun } from "../../../core/artifact/page-text.ts"
import type { ArtifactWhere } from "../../api.ts"
import { editCount } from "./edit-notes.ts"
import { changePage, type PageEditOp, type PageEditReply } from "./page-edit-api.ts"

/** How a page came to be: what the frame shows of it, and what else is in it. */
export type PageMade = {
  /** The frame does not show the change already: Undo, a restored version. */
  redraw: boolean
  /** The version it differs from by this change alone; null when it holds more. */
  from?: string | null | undefined
  /** The frame the change was typed in. */
  frame?: number | undefined
}

export type QueueOptions = {
  where: ArtifactWhere
  file: string | null
  /** A change is on its way: the page as it is remembered is no longer the page. */
  onSend?: (() => void) | undefined
  /** That change was answered, saved or not. */
  onAnswered?: (() => void) | undefined
  /** The page after a change. */
  onPage: (html: string, made: PageMade) => void
  /** A change was not saved, and the frame it was typed in still shows it. */
  onLost?: ((frame: number | undefined) => void) | undefined
  /** Which frame is on the screen: another number for each one that is loaded. */
  frameNow?: (() => number | undefined) | undefined
}

/** The page answers at once; one that does not has nothing to say. */
const KEPT_WITHIN = 400

export const reasonOf = (cause: unknown) =>
  cause instanceof Error ? cause.message : "The change was not saved. Try again."

/** Asks the page for the words still in the cursor's hands, and waits until it said them. */
export function useKept(tell: (data: Record<string, unknown>) => void) {
  const heard = useRef<(() => void) | null>(null)
  const ask = useCallback(
    () =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, KEPT_WITHIN)
        heard.current = () => {
          clearTimeout(timer)
          resolve()
        }
        tell({ kind: "edit-keep" })
      }),
    [tell],
  )
  const said = useCallback(() => heard.current?.(), [])
  return { ask, said }
}

const typedWords = (runs: readonly InlineRun[]): string =>
  runs
    .map((run) => {
      if (typeof run === "string") return run
      return "part" in run ? typedWords(run.runs ?? []) : " "
    })
    .join("")

/** A change that did not go: why, and the words the person typed, so they are not lost. */
function sayNotSaved(op: PageEditOp, cause: unknown) {
  const typed = op.kind === "text" ? typedWords(op.runs).trim() : ""
  toast.error(reasonOf(cause), typed ? { description: `Your words: ${typed}` } : undefined)
}

/** The look of a text is changed on its words now: the ones just typed may still have been on their way. */
function asItStands(op: PageEditOp, page: PageEditReply | null): PageEditOp {
  if (op.kind !== "style") return op
  const text = page?.units.find(({ id }) => id === op.unit)?.text
  return text === undefined ? op : { ...op, was: text }
}

/** That its agent was told is only a note of ours; Undo and Redo change nothing in the frame before they are done. */
function sayLost(op: PageEditOp, cause: unknown, lost: () => void) {
  if (op.kind !== "told") sayNotSaved(op, cause)
  if (op.kind === "text" || op.kind === "style") lost()
}

/** This window's time of editing, for the server: Cancel takes back all of it and nothing else. */
type Session = { id: string; tried: boolean; wrote: boolean }
const keyOf = ({ where, file }: QueueOptions) =>
  `qualitylayer-edit:${where.scope}:${where.id}:${file}`

/** The window keeps it while something of it is on the page, so loading it again goes on with it. */
function store<T>(use: (kept: Storage) => T): T | null {
  try {
    return use(sessionStorage)
  } catch {
    // Without a store, a window that is loaded again finds its edits as ones from before.
    return null
  }
}

/** What Cancel leaves is said: it was changed before Edit was opened, and its agent has not heard of it. */
function sayLeft(left: number) {
  if (left > 0)
    toast(`${editCount(left, 0)} from before ${left === 1 ? "stays" : "stay"} on the page.`)
}

/** The page as it was when Edit was opened; says why, where it could not be brought back. */
function useBack(
  options: RefObject<QueueOptions>,
  session: RefObject<Session>,
  settled: () => Promise<unknown>,
  latest: RefObject<PageEditReply | null>,
  take: (next: PageEditReply) => void,
) {
  return useCallback(async (): Promise<string | null> => {
    await settled()
    const { id, tried, wrote } = session.current
    const { where, file, onPage } = options.current
    const left = latest.current?.before ?? 0
    if (!tried || file === null) {
      sayLeft(left)
      return null
    }
    try {
      const next = await changePage(where, file, { kind: "back" }, id)
      take(next)
      if (next.html !== undefined) onPage(next.html, { redraw: true, from: next.from })
      sayLeft(left)
      return null
    } catch (cause) {
      // Nothing of this time was written, so there was nothing to take back.
      return wrote ? reasonOf(cause) : null
    }
  }, [options, session, settled, latest, take])
}

/** What the window keeps of an answered change, so a window loaded again still knows its own edits. */
function keep(op: PageEditOp, next: PageEditReply, session: Session, key: string) {
  if (op.kind === "told") store((kept) => kept.removeItem(key))
  else if (next.wrote !== false) {
    session.wrote = true
    store((kept) => kept.setItem(key, session.id))
  }
}

export function useEditQueue(options: RefObject<QueueOptions>) {
  const [reply, setReply] = useState<PageEditReply | null>(null)
  const latest = useRef<PageEditReply | null>(null)
  const tail = useRef<Promise<unknown>>(Promise.resolve())
  const session = useRef<Session>({ id: "", tried: false, wrote: false })
  const take = useCallback(
    (next: PageEditReply | null) => {
      if (next === null) store((kept) => kept.removeItem(keyOf(options.current)))
      // A machine with an older App says nothing of what was there before.
      const said = next && { ...next, before: next.before ?? 0 }
      latest.current = said
      setReply(said)
    },
    [options],
  )
  const make = useCallback(
    async (op: PageEditOp, redraw: boolean, frame: number | undefined) => {
      const { where, file, onPage, onAnswered } = options.current
      if (file === null) return
      try {
        if (op.kind !== "told") {
          session.current.tried = true
          options.current.onSend?.()
        }
        const next = await changePage(where, file, op, session.current.id)
        keep(op, next, session.current, keyOf(options.current))
        take(next)
        if (next.html !== undefined) onPage(next.html, { redraw, from: next.from, frame })
      } catch (cause) {
        sayLost(op, cause, () => options.current.onLost?.(frame))
      } finally {
        if (op.kind !== "told") onAnswered?.()
      }
    },
    [options, take],
  )
  const send = useCallback(
    (op: PageEditOp, redraw = false) => {
      const frame = options.current.frameNow?.()
      const sent = tail.current.then(() => make(asItStands(op, latest.current), redraw, frame))
      tail.current = sent
      return sent
    },
    [make, options],
  )
  /** A message that waits: its agent was told once it got it, whatever is open here by then. */
  const toldOnce = useCallback(
    (received: Promise<boolean>, revision: string) => {
      const { where, file } = options.current
      const { id } = session.current
      const told = async () => {
        if (file !== null && (await received))
          await changePage(where, file, { kind: "told", revision }, id)
      }
      // Untold, they are only told again with the next Done.
      void told().catch(() => undefined)
    },
    [options],
  )
  const settled = useCallback(() => tail.current, [])
  const back = useBack(options, session, settled, latest, take)
  const begin = useCallback(() => {
    const id = store((kept) => kept.getItem(keyOf(options.current)))
    session.current = { id: id ?? crypto.randomUUID(), tried: id !== null, wrote: id !== null }
  }, [options])
  const id = useCallback(() => session.current.id, [])
  return { reply, latest, take, send, settled, toldOnce, back, begin, id }
}
