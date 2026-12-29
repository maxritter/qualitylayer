// Nothing is missing: the change turns to the person. `verify_result` is written here and nowhere else,
// so no command can open the review past what `done` found.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { backgroundEnd } from "../factory-runtime/background.ts"
import { chatRequestMove } from "../factory-runtime/person-request.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { ensureFinalReview, FINAL, finalChatReview, record } from "../gate/gate.ts"
import { approvalAsk } from "../gate/gate-open-format.ts"
import { GATE_WAIT, personWait, waitsOutside } from "../gate/outside-wait.ts"
import { refreshPages } from "../pages/refresh.ts"
import { settleDecisions } from "../review/triage.ts"
import { ensureDraftDescription } from "../ship/closing-record.ts"
import { notedPage } from "../stop/reply.ts"
import { finalStop } from "../stop/stops.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { recordWithoutIndependentJudge } from "../verification.ts"
import type { DoneReply } from "./types.ts"

/** The pass, recorded once: the recorded checks and proof are what it rests on. */
async function recordPass(ctx: Ctx, task: Task): Promise<void> {
  if ((await readVerifyMode(ctx, task)) === "yours") return
  await recordWithoutIndependentJudge(ctx, task)
  await appendEvent(ctx, task, {
    event: "verify_result",
    passed: true,
    budgeted: false,
    iteration: task.iterations,
    judge: null,
    independent: false,
  })
}

/** A page that is broken or older than the code, in one sentence; a missing one holds nothing. */
async function pageWords(ctx: Ctx, task: Task): Promise<string[]> {
  const page = await notedPage(ctx, task, await finalStop(ctx, task))
  return page === null || page.words === "" ? [] : [page.words]
}

export async function openReview(ctx: Ctx, task: Task): Promise<Result<DoneReply>> {
  await recordPass(ctx, task)
  await settleDecisions(ctx, task)
  await ensureFinalReview(ctx, task)
  // In the background nobody reviews it: what stands is the end, and nothing is published.
  if (task.factory?.background) {
    const ended = await record(ctx, task, "approved", { by: "auto-mode", force: true })
    if (ended.ok) {
      const { message } = await backgroundEnd(task)
      return ok({ task: task.slug, kind: "ready", say: message })
    }
  }
  await refreshPages(ctx, task)
  await ensureDraftDescription(ctx, task)
  const chat = await finalChatReview(ctx, task)
  const change = chatRequestMove(await pinnedRunOf(ctx, task))
  const outside = waitsOutside(ctx, task)
  const words = [
    "The person's review is open.",
    ...(await pageWords(ctx, task)),
    "First tell them in one line what they can do now.",
    approvalAsk(FINAL, chat?.chat_questions),
    ...(chat?.chat_questions
      ? []
      : [
          outside
            ? personWait(ctx)
            : "End your turn: QualityLayer wakes you when they approve or comment.",
        ]),
    'When they want the pull request: `qualitylayer ship create --asked "<their exact words>"` right after the approval.',
    ...(change === null ? [] : [change.words]),
  ]
  return ok({
    task: task.slug,
    kind: "ready",
    say: words.join(" "),
    ...(outside ? { wait: GATE_WAIT } : {}),
    ...(chat?.chat_questions ? { chat_questions: chat.chat_questions } : {}),
  })
}
