// Edit, for a stop's page and an artifact alike: which text is chosen, one change after another on its way
// to the source, Undo and Redo, and Done, which tells the page's agent once what the person changed. The
// page in the frame already shows what was typed, so only Undo and Redo draw it again.

import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import type { PageChange } from "../../../core/artifact/page-changes.ts"
import type { PageStyle } from "../../../core/artifact/source-style.ts"
import type { ChosenText, EditSaid, FrameEdit } from "./frame-edit.ts"
import { pageKey, reopened } from "./note-store.ts"
import { type PageEditReply, readPageEdit } from "./page-edit-api.ts"
import { type QueueOptions, reasonOf, useEditQueue, useKept } from "./page-edit-queue.ts"
import { type EditSent, useTold } from "./use-told.ts"

export type EditView = "page" | "variations"

export type PageEditor = {
  on: boolean
  view: EditView
  setView: (view: EditView) => void
  chosen: ChosenText | null
  canUndo: boolean
  canRedo: boolean
  /** How many texts the person changed that the page's agent has not heard of. */
  changes: number
  /** Those of them Cancel leaves on the page: they were made before Edit was opened. */
  before: number
  /** Done is telling the agent. */
  finishing: boolean
  start: () => void
  /** No text can be changed here now, only commented on. */
  commentsOnly: boolean
  undo: () => void
  redo: () => void
  look: (property: PageStyle, value: string) => void
  /** Tells the agent and ends; false when it could not and the page stays open. */
  done: () => Promise<boolean>
  /** Ends the same way, but comments that were not sent stay on the page: another page is opened. */
  rest: () => Promise<boolean>
  /** Takes back what was changed since Edit began and ends; the comments of this time go too. */
  cancel: () => void
  /** What the frame is told; absent while nothing is edited. */
  frame: FrameEdit | undefined
  onSaid: (said: EditSaid) => void
}

export type PageEditorOptions = QueueOptions & {
  /** The page on the screen, as it was served. */
  html: string | null | undefined
  /** The person may change this page here. */
  can: boolean
  tell: (data: Record<string, unknown>) => void
  /** Only comments: no text of this page is the person's to change here. */
  commentsOnly?: boolean | undefined
  /** The comments of this time, where they wait for Done. */
  comments?:
    | {
        /**
         * Before Done looks at them: words still in an open field become a comment, and what is on its way
         * arrives. False when a comment could not be kept: Edit stays open with it.
         */
        settle: () => Promise<boolean> | boolean
        waiting: () => boolean
        /** Lets them go, with the words in an open field: nothing of them is kept anywhere. */
        discard: () => Promise<void> | void
      }
    | undefined
  /** Tells the page's agent; null when nobody needs to hear. */
  deliver?:
    | ((changes: readonly PageChange[], withComments: boolean) => Promise<EditSent | null>)
    | undefined
}

type Options = PageEditorOptions
type Queue = ReturnType<typeof useEditQueue>

/** Edit is open or not, and what it shows; leaving it forgets all of it. */
function useOpen(take: Queue["take"]) {
  const [on, setOn] = useState(false)
  const [view, setView] = useState<EditView>("page")
  const [chosen, setChosen] = useState<ChosenText | null>(null)
  const [finishing, setFinishing] = useState(false)
  const [locked, setLocked] = useState(false)
  const leave = useCallback(() => {
    setOn(false)
    setView("page")
    setChosen(null)
    setLocked(false)
    take(null)
  }, [take])
  return {
    ...{ on, setOn, view, setView, chosen, setChosen, finishing, setFinishing, leave },
    ...{ locked, setLocked },
  }
}

/** Its words stand as they were decided; what should change can still be said where somebody hears it. */
function decided(why: string, { comments }: Options, setLocked: (on: boolean) => void) {
  if (comments === undefined) throw new Error(why)
  toast(why)
  setLocked(true)
}

/** The texts of the page on the screen, read again for every version that is not the person's own. */
function useTexts(
  options: RefObject<Options>,
  queue: Queue,
  { on, leave, setLocked }: ReturnType<typeof useOpen>,
) {
  const { html, commentsOnly } = options.current
  const { latest, take, id } = queue
  const last = useRef(0)
  const read = useCallback(async () => {
    const { where, file } = options.current
    if (file === null || options.current.commentsOnly) return
    last.current += 1
    const mine = last.current
    const before = latest.current
    try {
      const state = await readPageEdit(where, file, id())
      // An answer that a later question or the person's own change overtook is about a version gone by.
      if (mine !== last.current || latest.current !== before) return
      if (state.locked === null) take(state)
      else decided(state.locked, options.current, setLocked)
    } catch (cause) {
      if (mine !== last.current) return
      toast.error(reasonOf(cause))
      leave()
    }
  }, [options, latest, take, id, leave, setLocked])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page on the screen is what is read again, and once its texts may be changed
  useEffect(() => {
    if (on && html !== latest.current?.html) void read()
  }, [on, html, commentsOnly, read])
}

/** The page leaves the screen, or was decided meanwhile: what was changed is told, then Edit ends. */
function useLeaving(
  over: boolean,
  { settled }: Queue,
  told: (leaving: boolean) => Promise<boolean>,
  leave: () => void,
) {
  const end = useRef(() => Promise.resolve())
  end.current = async () => {
    await settled()
    await told(true)
  }
  useEffect(() => () => void end.current(), [])
  useEffect(() => {
    if (over) void end.current().then(leave)
  }, [over, leave])
}

function frameOf(reply: PageEditReply | null, chosen: ChosenText | null): FrameEdit | undefined {
  if (reply === null) return undefined
  const choose = chosen === null ? {} : { choose: chosen.unit }
  return { units: reply.units, at: reply.revision, ...choose }
}

/** Every click is a place to comment on. */
const ONLY_COMMENTS: FrameEdit = { units: [], at: "comments" }
const NOTHING = { canUndo: false, canRedo: false, changes: [], before: 0 }

function useFrame(
  on: boolean,
  commentsOnly: boolean,
  reply: PageEditReply | null,
  chosen: ChosenText | null,
) {
  return useMemo(() => {
    if (!on) return undefined
    return commentsOnly ? ONLY_COMMENTS : frameOf(reply, chosen)
  }, [on, reply, chosen, commentsOnly])
}

/** The two ways out: Done keeps and tells, Cancel leaves the page as it was found. */
function useEnding({
  given,
  open,
  queue,
  ask,
  told,
}: {
  given: Options
  open: ReturnType<typeof useOpen>
  queue: Queue
  ask: () => Promise<void>
  told: (leaving: boolean) => Promise<boolean>
}) {
  /** What is still being typed reaches the source first. */
  const still = async () => {
    if (open.view === "page" && !given.commentsOnly && !open.locked) await ask()
    await queue.settled()
  }
  const end = async (leaving: boolean) => {
    open.setFinishing(true)
    const kept = (await given.comments?.settle()) ?? true
    await still()
    const heard = kept && (await told(leaving))
    if (heard) open.leave()
    open.setFinishing(false)
    return heard
  }
  const cancel = async () => {
    open.setFinishing(true)
    await given.comments?.discard()
    await still()
    const why = await queue.back()
    if (why !== null) toast.error(why)
    open.leave()
    open.setFinishing(false)
  }
  return { done: () => end(false), rest: () => end(true), cancel }
}

export function usePageEditor(given: Options): PageEditor {
  const options = useRef(given)
  options.current = given
  const { can, tell } = given
  const kept = useKept(tell)
  const queue = useEditQueue(options)
  const { reply, send } = queue
  const open = useOpen(queue.take)
  const { on, view, chosen, leave } = open
  const told = useTold(options, queue)
  useTexts(options, queue, open)
  useLeaving(on && !can, queue, told, leave)

  const { done, rest, cancel } = useEnding({ given, open, queue, ask: kept.ask, told })
  const step = async (kind: "undo" | "redo") => {
    await kept.ask()
    await send({ kind }, true)
  }
  const look = (property: PageStyle, value: string) => {
    if (chosen === null) return
    const { unit, text } = chosen
    tell({ kind: "edit-look", unit, property, value })
    void send({ kind: "style", unit, was: text, property, value })
  }
  const onSaid = (said: EditSaid) => {
    if (said.kind === "edit-kept") kept.said()
    else if (said.kind === "edit-chosen") open.setChosen(said.chosen)
    else void send({ kind: "text", unit: said.unit, was: said.was, runs: said.runs })
  }

  const commentsOnly = given.commentsOnly === true || open.locked
  const frame = useFrame(on, commentsOnly, reply, chosen)
  const { canUndo, canRedo, changes, before } = reply ?? NOTHING
  // Until the page's changes are read, neither way out knows what it would take back or tell.
  const reading = on && !commentsOnly && given.file !== null && reply === null
  return {
    on,
    commentsOnly,
    view,
    setView: open.setView,
    chosen,
    canUndo,
    canRedo,
    changes: changes.length,
    before,
    finishing: open.finishing || reading,
    start: () =>
      reopened(pageKey(given.where, given.file), () => {
        queue.begin()
        open.setOn(true)
      }),
    undo: () => void step("undo"),
    redo: () => void step("redo"),
    look,
    done,
    rest,
    cancel: () => void cancel(),
    frame,
    onSaid,
  }
}
