// Pointing at a stop's page: Annotate chooses an element or an area, selected words offer the same
// field. While the Plan is agreed, and once a stop is over, the words go straight to the task's agent
// (Max, 10 November: saving Plan feedback wakes the planner). At every other stop they are kept as a
// comment and go back together with the decision, unless the person asks now.

import { useMemo } from "react"
import type { ArtifactMark } from "../../artifact/ArtifactPageFrame.tsx"
import { type PreviewAsk, usePreviewAsk } from "../../artifact/use-preview-ask.ts"
import { type QuickAskResult, sendQuickAsk } from "../../quick-ask/deliver.ts"
import { anchorOf } from "./page-comments.ts"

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
  file,
  title,
  html,
}: {
  ask: PreviewAsk | undefined
  /** Set at a stop whose comments wait for the decision. */
  keep: KeepComment | undefined
  file: string
  title: string
  html: string
}) {
  const own = useMemo<PreviewAsk | undefined>(
    () =>
      ask === undefined || keep === undefined
        ? ask
        : {
            ...ask,
            mark: (at, name, mark) => ({
              ...ask.mark(at, name, mark),
              keep: kept(keep, mark),
              // Only into the open session: a stored note would wait for the decision after all.
              now: (draft) => sendQuickAsk(ask.task, draft, { wait: 1500 }),
            }),
          },
    [ask, keep],
  )
  return usePreviewAsk({
    open: true,
    ask: own,
    file,
    title,
    html,
    initialAnnotate: false,
    close: nothing,
  })
}

/** What a kept comment stores beside its words. */
export const commentAnchor = anchorOf
