import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { validateDoc } from "../docs/validate.ts"
import { isAdopted, originalIntact } from "../task/adoption.ts"
import { openQuestion } from "../task/question.ts"
import { batchReceipts, readBatch } from "../task/question-batch.ts"
import type { Task } from "../task/store.ts"
import { isDocStampedApproved } from "./gate-settle-stamp.ts"
import {
  type GateFile,
  gateStageConverged,
  PLAN_CHANGED,
  PLAN_INVALID,
  PLAN_TARGET,
} from "./gate-types.ts"
import { gateRevision, planApprovalMatches, reviewTargets } from "./revision.ts"

/**
 * A late Plan answer the planner has not folded in yet: its batch, question, number and answer time,
 * and whether the planner has read it (`question reply` accepts only an answer it was handed).
 */
type Unfolded = { batch: string; id: string; number: number; at: number; read: boolean }
type LateMember = { batch: string; id: string; number: number }
type StoredMember = { id?: unknown; late?: unknown; number?: unknown }
type StoredBatch = { id?: unknown; questions?: StoredMember[]; cancelled?: Record<string, unknown> }

export async function validatedPlanRevision(ctx: Ctx, task: Task): Promise<string | null> {
  const revision = await gateRevision(ctx, task, PLAN_TARGET)
  if (isAdopted(task) && !(await originalIntact(ctx, task))) return null
  for (const document of reviewTargets(PLAN_TARGET, task)) {
    const report = await validateDoc(ctx, task.dir, document, { runtimeDir: task.runtimeDir })
    if (!report.ok || !report.data.valid) return null
  }
  return revision === (await gateRevision(ctx, task, PLAN_TARGET)) ? revision : null
}

function collectLateMembers(stored: StoredBatch[]): Map<string, LateMember> {
  // A receipt is `<batch>:<question>:<answered at>`; each late, standing member by its prefix.
  const late = new Map<string, LateMember>()
  for (const batch of stored) {
    const questions = Array.isArray(batch?.questions) ? batch.questions : []
    for (const q of questions) {
      if (q?.late === true && typeof q.id === "string" && batch.cancelled?.[q.id] === undefined) {
        late.set(`${String(batch.id)}:${q.id}:`, {
          batch: String(batch.id),
          id: q.id,
          number: Number(q.number),
        })
      }
    }
  }
  return late
}

/**
 * Approve waits while the planner folds a late answer into the Plan: from the person's answer to a
 * `late` batch member until the agent's `question reply` for that answer (its receipt then reads
 * acted), so the person never approves a Plan text that is about to change.
 */
async function unfoldedLateAnswers(ctx: Ctx, task: Task): Promise<Unfolded[]> {
  let stored: unknown
  try {
    stored = JSON.parse(await ctx.fs.readFile(join(task.runtimeDir, "question-batches.json")))
  } catch {
    return []
  }
  if (!Array.isArray(stored)) return []
  const late = collectLateMembers(stored as StoredBatch[])
  if (late.size === 0) return []
  const unfolded = new Map<string, Unfolded>()
  for (const receipt of await batchReceipts(ctx, task)) {
    if (receipt.state === "acted") continue
    const cut = receipt.id.lastIndexOf(":") + 1
    const member = late.get(receipt.id.slice(0, cut))
    if (member !== undefined) {
      unfolded.set(member.id, {
        ...member,
        at: Number(receipt.id.slice(cut)),
        read: receipt.state === "picked-up",
      })
    }
  }
  return [...unfolded.values()].sort((a, b) => a.number - b.number)
}

const questionsNamed = (answers: Unfolded[]) =>
  answers.length === 1
    ? `question ${answers[0]?.number}`
    : `questions ${answers
        .slice(0, -1)
        .map((a) => a.number)
        .join(", ")} and ${answers.at(-1)?.number}`

/** The command that records what the planner did with an answer, as the batch replies name it. */
export const questionReplyCommand = (id: string, answerAt: number) =>
  `qualitylayer question reply ${id} --text "<what you did>" --answer-at ${answerAt}`

/** Why the person cannot approve the Plan yet because a late answer waits to be folded; null when none. */
export async function lateAnswerLock(ctx: Ctx, task: Task): Promise<string | null> {
  const answers = await unfoldedLateAnswers(ctx, task)
  if (answers.length === 0) return null
  return `Approve waits until the planner has folded your answer to ${questionsNamed(answers)}.`
}

/** When the person sent the latest late answer the planner has not folded in yet; null when none waits. */
export async function lateAnswerAt(ctx: Ctx, task: Task): Promise<number | null> {
  const answers = await unfoldedLateAnswers(ctx, task)
  return answers.length === 0 ? null : Math.max(...answers.map((a) => a.at))
}

/** The command that hands the planner a batch's saved answers, as the answer notice names it. */
const batchPollCommand = (batch: string) => `qualitylayer question poll --batch ${batch} --json`

/** An open question already linked to the Plan review, for the agent's next move. */
export async function planReviewQuestionMove(
  ctx: Ctx,
  task: Task,
): Promise<{ message: string; then_do: string } | null> {
  const batch = await readBatch(ctx, task)
  const single = await openQuestion(ctx, task)
  for (const question of [...(batch?.questions ?? []), single]) {
    const finding = question?.settles?.find((item) => /^plan:finding:\d+$/.test(item))
    if (question && finding)
      return {
        message: `Plan review finding ${finding.slice("plan:finding:".length)} waits for the answer to question ${question.id}.`,
        then_do: "qualitylayer next",
      }
  }
  return null
}

/**
 * The planner's side of that lock: the person waits on it, not the other way round. The sentence
 * for its reply and the `then_do` it can run now: reading each batch with an answer it has not read,
 * first, then recording each fold it can record; null when no late answer waits.
 */
export async function lateAnswerMove(
  ctx: Ctx,
  task: Task,
): Promise<{ message: string; then_do: string } | null> {
  const answers = await unfoldedLateAnswers(ctx, task)
  if (answers.length === 0) return null
  const one = answers.length === 1
  const unread = answers.filter((a) => !a.read)
  const reads = [...new Set(unread.map((a) => batchPollCommand(a.batch)))]
  const replies = answers.filter((a) => a.read).map((a) => questionReplyCommand(a.id, a.at))
  return {
    message:
      `The person's ${one ? "answer" : "answers"} to ${questionsNamed(answers)} ${one ? "is" : "are"} saved; Approve stays locked until you fold ${one ? "it" : "them"} into the Plan. ` +
      (unread.length > 0
        ? `Read ${unread.length === 1 ? "the new answer" : "the new answers"} with the command in \`then_do\` first, fold ${unread.length === 1 ? "it" : "each"} in, and record what you did with \`qualitylayer question reply <id> --text "<what you did>" --answer-at <receipt.saved>\`, also when the Plan does not change.`
        : "Record each with the command in `then_do`, also when the Plan does not change."),
    then_do: [...reads, ...replies].join("; "),
  }
}

export async function planApprovalLock(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
): Promise<string | null> {
  const alreadyBound =
    gate.decision === "approved" &&
    (gateStageConverged(task, gate) ||
      (await isDocStampedApproved(ctx, join(task.dir, PLAN_TARGET))))
  if (gate.target !== PLAN_TARGET || gate.settled === true || alreadyBound) return null
  const revision = await validatedPlanRevision(ctx, task)
  if (revision === null) return PLAN_INVALID
  if (gate.decision !== "approved") return null
  return (await planApprovalMatches(ctx, task, gate.revision, revision)) ? null : PLAN_CHANGED
}
