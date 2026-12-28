// Done tells the page's agent what was changed and said, once: it counts as told when the agent has it.

import { type RefObject, useCallback } from "react"
import { toast } from "sonner"
import { reasonOf, type useEditQueue } from "./page-edit-queue.ts"
import type { PageEditorOptions as Options } from "./use-page-editor.ts"

type Queue = ReturnType<typeof useEditQueue>

/** What became of a message to the page's agent. */
export type EditSent = {
  /** For the person. */
  words?: string | null
  /** Set while it waits in the App: whether the agent got it in the end. */
  received?: Promise<boolean> | undefined
}

/** Comments wait for Done: a page that only leaves the screen keeps them where they are. */
const withNotes = ({ comments }: Options, leaving: boolean) =>
  !leaving && comments?.waiting() === true

/** The page's agent hears what changed; false when it did not and Edit stays open. */
export function useTold(options: RefObject<Options>, { latest, send, toldOnce }: Queue) {
  return useCallback(
    async (leaving = false): Promise<boolean> => {
      const state = latest.current
      const changes = state?.changes ?? []
      const comments = withNotes(options.current, leaving)
      if (changes.length === 0 && !comments) return true
      let received: Promise<boolean> | undefined
      try {
        const sent = await options.current.deliver?.(changes, comments)
        if (sent?.words) toast.success(sent.words)
        received = sent?.received
      } catch (cause) {
        toast.error(reasonOf(cause))
        return false
      }
      if (state === null || changes.length === 0) return true
      if (received) toldOnce(received, state.revision)
      else await send({ kind: "told", revision: state.revision })
      return true
    },
    [options, latest, send, toldOnce],
  )
}
