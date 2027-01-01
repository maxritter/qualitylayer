// Nothing is missing: the change turns to the person. `verify_result` is written here and nowhere else,
// so no command can open the review past what `done` found.

import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { redactTaskRecords } from "../code-quality/scanners/redact.ts"
import { backgroundEnd } from "../factory-runtime/background.ts"
import { chatRequestMove } from "../factory-runtime/person-request.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { finalLetGo } from "../gate/final-approval.ts"
import { ensureFinalReview, FINAL, finalChatReview, record } from "../gate/gate.ts"
import { approvalAsk } from "../gate/gate-open-format.ts"
import { APPROVE_PULL_REQUEST } from "../gate/gate-types.ts"
import { GATE_WAIT, personWait, waitsOutside } from "../gate/outside-wait.ts"
import { pickedWords } from "../gate/request-picked.ts"
import { commitsSince } from "../git/commits-since.ts"
import { newFilesWords } from "../git/left-out.ts"
import { editedByTask, foreignFiles, taskFiles } from "../git/task-change.ts"
import { quotedBlock } from "../quoted.ts"
import { settleDecisions } from "../review/triage.ts"
import { ensureDraftDescription } from "../ship/closing-record.ts"
import { names } from "../ship/commit-stopped.ts"
import { createCommand } from "../ship/publish-choices.ts"
import { alsoSaid, openThings } from "../stop/facts-words.ts"
import { proofBehind } from "../stop/point-words.ts"
import { stopProof } from "../stop/proof.ts"
import { notedPage } from "../stop/reply.ts"
import { finalStop } from "../stop/stops.ts"
import type { StopFacts } from "../stop/types.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { readAllVerdictEntries } from "../verdicts-read.ts"
import { receiptPath, recordProven } from "../verification.ts"
import { overWithoutThem } from "./over-without-them.ts"
import { pageToDraw } from "./page-to-draw.ts"
import { pointStates } from "./points.ts"
import { BUILT_HERE, readEnded, readReviews } from "./reviews.ts"
import { ownRounds } from "./rounds.ts"
import type { DoneReply } from "./types.ts"

/** The points only a picture from before the last change shows: worth a look, and no reason to wait. */
async function agedPictures(ctx: Ctx, task: Task): Promise<string[]> {
  const aged = (await pointStates(ctx, task)).filter((found) => proofBehind(found)?.old)
  if (aged.length === 0) return []
  const points = aged.map(({ point }) => point.n).join(", ")
  return [
    `Taken before the last change, and the page says so: the pictures of Done means ${points}. Where that change can be seen in them, take them again with \`qualitylayer evidence shot <name> --url <address> --point <n>\`; the review is open either way.`,
  ]
}

const newFiles = async (ctx: Ctx, task: Task): Promise<string[]> =>
  newFilesWords(ctx, task, await taskFiles(ctx, task), await editedByTask(ctx, task))

/** What of the checkout nobody read for this task, and what the reviewers noted beside their verdict. */
async function afterReading(ctx: Ctx, task: Task): Promise<string[]> {
  const { others } = await commitsSince(ctx, task)
  const beside = await foreignFiles(ctx, task)
  const noted: string[] = []
  for (const { id } of await readReviews(ctx, task)) {
    const answer = (await readEnded(ctx, task, id))?.answer
    const lines = await readAllVerdictEntries(ctx, task, id)
    if (answer && lines.some(({ verdict }) => verdict === "note"))
      noted.push(`\`${join(task.dir, answer)}\``)
  }
  return [
    ...(others.length === 0
      ? []
      : [
          `Other sessions committed to the same checkout, and nobody read that for this task: ${names(others)}.`,
        ]),
    ...(beside.length === 0
      ? []
      : [
          `Not committed in the same checkout and no part of this change: ${names(beside)}. The checks ran beside them, and nobody read them for this task.`,
        ]),
    ...(noted.length === 0
      ? []
      : [`What the reviewers noted beside their verdict is in ${noted.join(", ")}.`]),
  ]
}

/** The pass, recorded once: the recorded checks and proof are what it rests on. Whether this call did. */
async function recordPass(ctx: Ctx, task: Task): Promise<boolean> {
  if ((await readVerifyMode(ctx, task)) === "yours") return false
  const rounds = await ownRounds(ctx, task)
  const judge = rounds.at(-1)?.judge ?? null
  await recordProven(ctx, task, rounds.length > 0)
  // Until version 17: what 16.0 handed a reviewer and never read back is replaced by this pass.
  await ctx.fs.remove(receiptPath(task))
  await appendEvent(ctx, task, {
    event: "verify_result",
    passed: true,
    budgeted: false,
    iteration: task.iterations,
    judge,
    independent: judge !== null && judge !== BUILT_HERE,
  })
  return true
}

/** What the person decides on although it is open or was not shown, for the agent to say in the chat. */
function staysOpen(facts: StopFacts | null, opened: boolean): string {
  if (facts === null) return ""
  const left = openThings(facts)
  const said = alsoSaid(facts)
  const also = said.length === 0 ? "" : `\n\nTell them this too: ${said.join(". ")}.`
  const block = (lead: string, things: readonly string[]) =>
    things.length === 0
      ? ""
      : `\n\n${lead}\n${quotedBlock(things.map((each) => `- ${each}`).join("\n"))}`
  // Named once, as the review opens: said again at each call it would read as something that holds it up.
  const smaller = opened ? (facts.smaller ?? []).map(({ what }) => what) : []
  return [
    also,
    block(
      'This stays open. Tell them each with its reason, before they decide. One you fixed meanwhile: `qualitylayer done --fixed "<the id you left it by>"`.',
      left,
    ),
    block(
      "Smaller findings. They hold nothing up, and the person sees them in the review:",
      smaller,
    ),
  ].join("")
}

/** `unchecked`: the scans that did not run, for the person to hear. */
export async function openReview(
  ctx: Ctx,
  task: Task,
  unchecked: readonly string[] = [],
): Promise<Result<DoneReply>> {
  // What the proof and the reviewers wrote goes out with the change: no secret with it.
  await redactTaskRecords(ctx, task)
  const opened = await recordPass(ctx, task)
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
  const stop = await finalStop(ctx, task)
  await notedPage(ctx, task, stop)
  const facts = stop === null ? null : (await stopProof(ctx, task, stop)).facts
  const more = opened
    ? [
        ...(await afterReading(ctx, task)),
        ...(await agedPictures(ctx, task)),
        ...(await newFiles(ctx, task)),
      ]
    : []
  const letGo = await finalLetGo(ctx, task)
  const over = letGo && (await overWithoutThem(ctx, task, { letGo, facts, unchecked, more }))
  if (over) return over
  const chat = await finalChatReview(ctx, task)
  const offered = chat?.chat_review.flatMap(({ choices }) => choices.map(({ label }) => label))
  const picked = offered?.includes(APPROVE_PULL_REQUEST)
    ? `${pickedWords(task.slug)} Otherwise only`
    : "Only"
  const change = chatRequestMove(await pinnedRunOf(ctx, task))
  const outside = waitsOutside(ctx, task)
  const words = [
    letGo === null
      ? "The person's review is open."
      : "The person switched this task's approvals off, but something stays open, so their review is open after all.",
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
    `Once they approve, nothing is left to run. ${picked} when they want the pull request: \`${createCommand(task.slug)} --asked "<their exact words>"\`.`,
    ...(change === null ? [] : [change.words]),
    ...more,
  ]
  return ok({
    task: task.slug,
    kind: "ready",
    say: [`${words.join(" ")}${staysOpen(facts, opened)}`, opened && (await pageToDraw(ctx, task))]
      .filter(Boolean)
      .join("\n\n"),
    ...(outside ? { wait: GATE_WAIT } : {}),
    ...(chat?.chat_questions ? { chat_questions: chat.chat_questions } : {}),
  })
}
