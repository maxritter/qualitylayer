// The way of a change from the page to its source: the page is asked for what is still being typed, then
// one change after another is made on the page the one before it left.

import { type RefObject, useCallback, useRef, useState } from "react"
import { toast } from "sonner"
import type { InlineRun } from "../../../core/artifact/page-text.ts"
import type { ArtifactWhere } from "../../api.ts"
import { changePage, type PageEditOp, type PageEditReply } from "./page-edit-api.ts"

export type QueueOptions = {
  where: ArtifactWhere
  file: string | null
  /** The page after a change: `redraw` where the frame does not show it already. */
  onPage: (html: string, redraw: boolean) => void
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

export function useEditQueue(options: RefObject<QueueOptions>) {
  const [reply, setReply] = useState<PageEditReply | null>(null)
  const latest = useRef<PageEditReply | null>(null)
  const tail = useRef<Promise<unknown>>(Promise.resolve())
  const take = useCallback((next: PageEditReply | null) => {
    latest.current = next
    setReply(next)
  }, [])
  const make = useCallback(
    async (op: PageEditOp, redraw: boolean) => {
      const { where, file, onPage } = options.current
      if (file === null) return
      try {
        const next = await changePage(where, file, op)
        take(next)
        if (next.html !== undefined) onPage(next.html, redraw)
      } catch (cause) {
        sayNotSaved(op, cause)
      }
    },
    [options, take],
  )
  const send = useCallback(
    (op: PageEditOp, redraw = false) => {
      const sent = tail.current.then(() => make(asItStands(op, latest.current), redraw))
      tail.current = sent
      return sent
    },
    [make],
  )
  const settled = useCallback(() => tail.current, [])
  return { reply, latest, take, send, settled }
}
