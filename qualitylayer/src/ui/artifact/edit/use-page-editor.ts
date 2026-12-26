// Edit, for a stop's page and an artifact alike: which text is chosen, one change after another on its way
// to the source, Undo and Redo, and Done, which tells the page's agent once what the person changed. The
// page in the frame already shows what was typed, so only Undo and Redo draw it again.

import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import type { PageChange } from "../../../core/artifact/page-changes.ts"
import type { PageStyle } from "../../../core/artifact/source-style.ts"
import type { ChosenText, EditSaid, FrameEdit } from "./frame-edit.ts"
import { type PageEditReply, readPageEdit } from "./page-edit-api.ts"
import { type QueueOptions, reasonOf, useEditQueue, useKept } from "./page-edit-queue.ts"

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
  /** Done is telling the agent. */
  finishing: boolean
  start: () => void
  undo: () => void
  redo: () => void
  look: (property: PageStyle, value: string) => void
  /** Tells the agent and ends; false when it could not and the page stays open. */
  done: () => Promise<boolean>
  /** What the frame is told; absent while nothing is edited. */
  frame: FrameEdit | undefined
  onSaid: (said: EditSaid) => void
}

type Options = QueueOptions & {
  /** The page on the screen, as it was served. */
  html: string | null | undefined
  /** The person may change this page here. */
  can: boolean
  tell: (data: Record<string, unknown>) => void
  /** Tells the page's agent; the words for the person, or null when nobody needs to hear. */
  deliver?: ((changes: readonly PageChange[]) => Promise<string | null>) | undefined
}

type Queue = ReturnType<typeof useEditQueue>

/** Edit is open or not, and what it shows; leaving it forgets all of it. */
function useOpen(take: Queue["take"]) {
  const [on, setOn] = useState(false)
  const [view, setView] = useState<EditView>("page")
  const [chosen, setChosen] = useState<ChosenText | null>(null)
  const [finishing, setFinishing] = useState(false)
  const leave = useCallback(() => {
    setOn(false)
    setView("page")
    setChosen(null)
    take(null)
  }, [take])
  return { on, setOn, view, setView, chosen, setChosen, finishing, setFinishing, leave }
}

/** The texts of the page on the screen, read again for every version that is not the person's own. */
function useTexts(options: RefObject<Options>, queue: Queue, on: boolean, leave: () => void) {
  const { html } = options.current
  const { latest, take } = queue
  const read = useCallback(async () => {
    const { where, file } = options.current
    if (file === null) return
    try {
      const state = await readPageEdit(where, file)
      if (state.locked !== null) throw new Error(state.locked)
      take(state)
    } catch (cause) {
      toast.error(reasonOf(cause))
      leave()
    }
  }, [options, take, leave])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page on the screen is what is read again
  useEffect(() => {
    if (on && html !== latest.current?.html) void read()
  }, [on, html, read])
}

/** The page's agent hears what changed; false when it did not and Edit stays open. */
function useTold(options: RefObject<Options>, { latest, send }: Queue) {
  return useCallback(async (): Promise<boolean> => {
    const state = latest.current
    if (state === null || state.changes.length === 0) return true
    try {
      const words = await options.current.deliver?.(state.changes)
      if (words) toast.success(words)
    } catch (cause) {
      toast.error(reasonOf(cause))
      return false
    }
    await send({ kind: "told", revision: state.revision })
    return true
  }, [options, latest, send])
}

/** The page leaves the screen, or was decided meanwhile: what was changed is told, then Edit ends. */
function useLeaving(
  over: boolean,
  { settled }: Queue,
  told: () => Promise<boolean>,
  leave: () => void,
) {
  const end = useRef(() => Promise.resolve())
  end.current = async () => {
    await settled()
    await told()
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

const NOTHING = { canUndo: false, canRedo: false, changes: [] }

export function usePageEditor(given: Options): PageEditor {
  const options = useRef(given)
  options.current = given
  const { can, tell } = given
  const kept = useKept(tell)
  const queue = useEditQueue(options)
  const { reply, send, settled } = queue
  const open = useOpen(queue.take)
  const { on, view, chosen, leave } = open
  const told = useTold(options, queue)
  useTexts(options, queue, on, leave)
  useLeaving(on && !can, queue, told, leave)

  const done = async () => {
    open.setFinishing(true)
    if (view === "page") await kept.ask()
    await settled()
    const heard = await told()
    if (heard) leave()
    open.setFinishing(false)
    return heard
  }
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

  const frame = useMemo(() => (on ? frameOf(reply, chosen) : undefined), [on, reply, chosen])
  const { canUndo, canRedo, changes } = reply ?? NOTHING
  return {
    on,
    view,
    setView: open.setView,
    chosen,
    canUndo,
    canRedo,
    changes: changes.length,
    finishing: open.finishing,
    start: () => open.setOn(true),
    undo: () => void step("undo"),
    redo: () => void step("redo"),
    look,
    done,
    frame,
    onSaid,
  }
}
