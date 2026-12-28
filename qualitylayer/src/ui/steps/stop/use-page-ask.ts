// Pointing at a stop's page: while it is edited a click on anything but a text chooses it, and selected
// words offer the same field at any time. While the Plan is agreed, and once a stop is over, the words go straight to the task's agent
// (Max, 10 November: saving Plan feedback wakes the planner). At every other stop they are kept as a
// comment and go back together with the decision, unless the person asks now.

import { useMemo, useRef } from "react"
import type { ArtifactMark } from "../../artifact/ArtifactPageFrame.tsx"
import { type PreviewAsk, usePreviewAsk } from "../../artifact/use-preview-ask.ts"
import { type QuickAskResult, sendQuickAsk } from "../../quick-ask/deliver.ts"
import { anchorOf } from "./page-comments.ts"
import type { StopNotes } from "./use-stop-notes.ts"

export type KeepComment = (text: string, mark: ArtifactMark) => Promise<void>

const nothing = () => undefined

/** The field's words as a comment on the place; the answer says it waits for the decision. */
const kept =
  (keep: KeepComment, mark: ArtifactMark) =>
  async ({ text }: { text: string }): Promise<QuickAskResult> => {
    try {
      await keep(text, mark)
      return { status: "kept", where: "page" }
    } catch (cause) {
      return {
        status: "failed",
        reason: cause instanceof Error ? cause.message : "Try again.",
      }
    }
  }

export function usePageAsk({
  ask,
  keep,
  note,
  file,
  title,
  html,
  drawn,
}: {
  ask: PreviewAsk | undefined
  /** Set at a stop whose comments wait for the decision. */
  keep: KeepComment | undefined
  /** Set while the page is edited: what the field does with its words then. */
  note: StopNotes["field"] | undefined
  file: string
  title: string
  html: string
  /** The version as it was drawn, before what the person typed on it. */
  drawn: string
}) {
  const latest = useRef(note)
  latest.current = note
  const own = useMemo<PreviewAsk | undefined>(
    () =>
      ask && {
        ...ask,
        mark: (at, name, mark) => {
          const field = ask.mark(at, name, mark)
          const { current: noted } = latest
          const note = noted && { note: noted(mark, mark.controls?.places ?? [mark]) }
          if (keep === undefined) return { ...field, ...note }
          return {
            ...field,
            ...(note ?? { keep: kept(keep, mark) }),
            // Only into the open session: a stored note would wait for the decision after all.
            now: async (draft) => {
              const sent = await sendQuickAsk(ask.task, draft, { wait: 1500 })
              // A comment that stood here has gone with these words.
              if (sent.status !== "failed") note?.note.remove?.()
              return sent
            },
          }
        },
      },
    [ask, keep],
  )
  return usePreviewAsk({
    open: true,
    ask: own,
    file,
    title,
    html,
    drawn,
    initialAnnotate: false,
    close: nothing,
  })
}

/** What a kept comment stores beside its words. */
export const commentAnchor = anchorOf
