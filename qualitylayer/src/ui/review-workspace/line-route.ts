// Where a comment on a line of the code goes. At a stop it waits and goes back with the person's
// decision. While agents work it is stored on the task and sent at once: into the open session when it
// can take words in mid-turn, else it wakes an idle one, and one that is busy or runs outside the App
// takes it at its next step. A stored comment is never lost to a closed window.

import { stageGateHold } from "../../core/factory-runtime/stage-hold.ts"
import { findingFileStamp } from "../../core/review/line-drafts.ts"
import type { Walkthrough } from "../../core/review/walkthrough.ts"
import type { MessageDraft } from "../agent-window/conversation/context-draft.ts"
import type { Api, TaskDetail } from "../api.ts"
import { type QuickAskResult, sendQuickAsk } from "../quick-ask/deliver.ts"
import type { QuickAskMark } from "../quick-ask/store.ts"
import { filesIn } from "./freshness.ts"
import { lineDraftsAfter } from "./line-drafts.ts"
import type { CodeMark } from "./ReviewWorkspace.tsx"

/** How long an open session's window is waited for before the stored comment does the work alone. */
const LIVE_WAIT_MS = 1_000

type Task = Pick<TaskDetail, "id" | "comments" | "gate" | "factoryRun">

/** The final review waits: a line comment is a draft of its decision. */
export const finalReviewOpen = ({ gate }: Pick<Task, "gate">): boolean =>
  gate !== null && gate.target === "final" && gate.decision === "pending" && !gate.settled

/** A stop waits for the person, so nobody writes code now. */
export const stopOpen = (task: Pick<Task, "gate" | "factoryRun">): boolean =>
  finalReviewOpen(task) || stageGateHold(task.factoryRun) !== null

const NO_FILES = "A comment on a line takes words only. Remove the files and add it again."

const failure = (cause: unknown): QuickAskResult => ({
  status: "failed",
  reason: cause instanceof Error ? cause.message : "Try again.",
})

const placeOf = ({ path, side, start, end, quote }: CodeMark) => ({
  kind: "diff" as const,
  id: path,
  line: start,
  ...(end > start ? { end } : {}),
  ...(side === "old" ? { side } : {}),
  quote,
})

/** The version of the file the comment names; a mark made on a part of it keeps that part. */
function stampFor(change: Walkthrough, mark: CodeMark): string | undefined {
  const file = filesIn(change).find((each) => each.path === mark.path)
  const exact = file?.parts?.some((part) => part.stamp === mark.stamp)
  return exact ? mark.stamp : findingFileStamp(file)
}

async function keepAsDraft(
  api: Api,
  task: Task,
  change: Walkthrough,
  mark: CodeMark,
  text: string,
) {
  const { path: file, side, start, end, quote } = mark
  const stamp = stampFor(change, mark)
  await api.putComments(
    task.id,
    "final",
    lineDraftsAfter(task, {
      add: {
        anchor: { file, side, line: end, ...(stamp ? { stamp } : {}) },
        remark: text,
        text: start === end ? quote : `(from line ${start}) ${quote}`,
        ask: "change",
      },
    }),
  )
}

async function sendNow(
  api: Api,
  task: Task,
  mark: CodeMark,
  draft: MessageDraft,
): Promise<QuickAskResult> {
  const { comment, wake } = await api.buildComment(task.id, placeOf(mark), draft.text)
  if (wake?.status === "delivered") return { status: "delivered", where: "conversation" }
  // The words carry the comment's id: an agent that also takes the stored one knows it as the same.
  const live = await sendQuickAsk(
    task.id,
    {
      ...draft,
      recorded: true,
      text: `${draft.text}\n\nAnswer it on its line: qualitylayer comments resolve ${comment.id} --answer "<what changed>"`,
    },
    { wait: LIVE_WAIT_MS },
  )
  return live.status === "delivered" ? live : { status: "queued", where: "conversation" }
}

type Deliver = (draft: MessageDraft) => Promise<QuickAskResult>
type Reload = (() => void) | undefined

/** Says how a delivery went, and reads the task again either way. */
const delivering =
  (run: Deliver, reload: Reload): Deliver =>
  async (draft) => {
    try {
      return await run(draft)
    } catch (cause) {
      return failure(cause)
    } finally {
      reload?.()
    }
  }

/** Stores the words until the person decides. Files cannot wait with them, so those are refused first. */
function keeping(store: (draft: MessageDraft) => Promise<unknown>, reload: Reload): Deliver {
  const kept = delivering(async (draft) => {
    await store(draft)
    return { status: "kept", where: "page" }
  }, reload)
  return async (draft) =>
    draft.files.length > 0 ? { status: "failed", reason: NO_FILES } : kept(draft)
}

/** How the quick field on a marked line delivers its words, for the state the task is in. */
export function lineRoute({
  api,
  task,
  change,
  mark,
  reload,
}: {
  api: Api
  task: Task
  change: Walkthrough
  mark: CodeMark
  reload: Reload
}): Pick<QuickAskMark, "keep" | "send"> {
  if (finalReviewOpen(task))
    return {
      keep: keeping(({ text }) => keepAsDraft(api, task, change, mark, text), reload),
    }
  if (stageGateHold(task.factoryRun) !== null)
    return {
      keep: keeping(
        ({ text }) => api.buildComment(task.id, placeOf(mark), text, { hold: true }),
        reload,
      ),
    }
  // Files cannot be stored with a comment: with them the words go into the open session, as typed there.
  return {
    send: delivering(
      (draft) =>
        draft.files.length > 0 ? sendQuickAsk(task.id, draft) : sendNow(api, task, mark, draft),
      reload,
    ),
  }
}
