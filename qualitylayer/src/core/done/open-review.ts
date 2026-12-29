// Nothing is missing: the change turns to the person. `verify_result` is written here and nowhere else,
// so no command can open the review past what `done` found.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { redactTaskRecords } from "../code-quality/scanners/redact.ts"
import { backgroundEnd } from "../factory-runtime/background.ts"
import { chatRequestMove } from "../factory-runtime/person-request.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { ensureFinalReview, FINAL, finalChatReview, record } from "../gate/gate.ts"
import { approvalAsk } from "../gate/gate-open-format.ts"
import { GATE_WAIT, personWait, waitsOutside } from "../gate/outside-wait.ts"
import { settleDecisions } from "../review/triage.ts"
import { ensureDraftDescription } from "../ship/closing-record.ts"
import { notedPage } from "../stop/reply.ts"
import { finalStop } from "../stop/stops.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { receiptPath, recordProven } from "../verification.ts"
import { ownRounds } from "./rounds.ts"
import type { DoneReply } from "./types.ts"

/** The pass, recorded once: the recorded checks and proof are what it rests on. */
async function recordPass(ctx: Ctx, task: Task): Promise<void> {
  if ((await readVerifyMode(ctx, task)) === "yours") return
  const rounds = await ownRounds(ctx, task)
  await recordProven(ctx, task, rounds.length > 0)
  // Until version 17: what 16.0 handed a reviewer and never read back is replaced by this pass.
  await ctx.fs.remove(receiptPath(task))
  await appendEvent(ctx, task, {
    event: "verify_result",
    passed: true,
    budgeted: false,
    iteration: task.iterations,
    judge: rounds.at(-1)?.judge ?? null,
    independent: rounds.length > 0,
  })
}

/** `unchecked`: the scans that did not run, for the person to hear. */
export async function openReview(
  ctx: Ctx,
  task: Task,
  unchecked: readonly string[] = [],
): Promise<Result<DoneReply>> {
  // What the proof and the reviewers wrote goes out with the change: no secret with it.
  await redactTaskRecords(ctx, task)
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
  await ensureDraftDescription(ctx, task)
  // The version of the page they read now is on record.
  await notedPage(ctx, task, await finalStop(ctx, task))
  const chat = await finalChatReview(ctx, task)
  const change = chatRequestMove(await pinnedRunOf(ctx, task))
  const outside = waitsOutside(ctx, task)
  const words = [
    "The person's review is open.",
    unchecked.length === 0
      ? "First tell them in one line what they can do now."
      : `First tell them in one line what they can do now, and that this did not run: ${unchecked.join(", ")}.`,
    approvalAsk(FINAL, chat?.chat_questions),
    ...(chat?.chat_questions
      ? []
      : [
          outside
            ? `Then ${personWait(ctx)}`
            : "End your turn: QualityLayer wakes you when they approve or comment.",
        ]),
    'Once they approve, nothing is left to run. Only when they want the pull request: `qualitylayer ship create --asked "<their exact words>"`.',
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
