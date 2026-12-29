// `qualitylayer next`: the read-only compass. It says where the task is (step, Verify's mode), what
// is open, who is waited for and the moves open now, from the one table in moves.ts. It never
// writes: any number of calls leaves every byte of the task folder and its runtime folder as they
// were. Every change is a verb (plan §3.7).

import { freshHandoverMessage, isWaitMove, messageOf, moveStateOf, outsideWaitOf } from "#engine"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { CompassOpen } from "../engine-client/contract.ts"
import { withFactoryStage } from "../factory-runtime/stage-compass.ts"
import { flowStepOf, type GateMode } from "../flow.ts"
import { planReviewQuestionMove, readGate } from "../gate/gate.ts"
import { approvalsOf } from "../gate/plan-approval.ts"
import { type SharedCheckoutOverlap, sharedOverlapNotice } from "../git/session-edits.ts"
import { matchingStartRoute, readStart } from "../handoff/start.ts"
import { hasBriefBeenSeen } from "../next-once.ts"
import { type RepoRef, resolveRepo } from "../paths.ts"
import { reviewCompass } from "../review/review-only-brief.ts"
import { openPageFields, type PageField } from "../stop/reply.ts"
import { titleForAgent } from "../task/adoption-context.ts"
import { isArchived } from "../task/archive.ts"
import { sessionKey } from "../task/binding.ts"
import type { VerifyMode } from "../task/stages.ts"
import {
  EARLIER_LAYOUT_REASON,
  isCurrentLayout,
  lostIdentity,
  readmeFrontmatter,
  resolveTask,
  type Task,
} from "../task/store.ts"
import { planNotes } from "./compass-notes.ts"
import { briefStepOf, type Move, type MoveState, meantVerb, movesOf, waitingFor } from "./moves.ts"
import { timeoutSignal } from "./shared.ts"
import { shipCommand, waitingShips } from "./ship.ts"

export { moveStateOf } from "#engine"

/**
 * The user's words without the skill's own invocation. Claude Code drops its `/ql`, Codex passes
 * `$ql` on as part of the message, so an agent may hand either along.
 */
export function stripInvocation(rawWords: string): string {
  return rawWords
    .trim()
    .replace(/^[/$](?:qualitylayer|ql)\b[:,]?\s*/i, "")
    .trim()
}

export type Compass = {
  task: string | null
  title?: string
  /** A Chat's first message, whole and in the person's own words: its start prompt only names the task. */
  request?: string
  step: "plan" | "implement" | "verify" | null
  stage?: string
  pace?: "fast" | "thorough"
  timeout_seconds?: number
  shared_checkout_overlap?: SharedCheckoutOverlap
  mode?: VerifyMode
  open?: CompassOpen
  waiting_for?: string
  moves: Move[]
  brief?: string
  /** The page the person reads now, while something is left to do on it. */
  page?: PageField["page"]
  message: string
  /** The verb an old `next <word>` meant: nothing changed, this is the command that does it. */
  meant?: string
}

async function noTaskCompass(ctx: Ctx, repo: RepoRef, words: string): Promise<Result<Compass>> {
  // A Plan file written over leaves its task unseen: the reply names it, never a second start.
  const lost = await lostIdentity(ctx, repo)
  if (lost !== null)
    return ok({
      task: null,
      step: null,
      moves: [{ command: lost.move, does: `go on with task ${lost.slug}`, by: "agent" }],
      message: lost.message,
    })
  const state: MoveState = { stage: "none" }
  const meant = words === "" ? null : (meantVerb(words, state) ?? startOf(words))
  // An approved task is no longer open: until its closing step ran, that step is the move.
  const closing = (await waitingShips(ctx, repo)).map(({ slug }) => slug)
  return ok({
    task: null,
    step: null,
    moves: [
      ...closing.map((slug) => ({
        command: shipCommand(slug),
        does: `finish the approved task ${slug}`,
        by: "agent" as const,
      })),
      ...movesOf(state),
    ],
    message:
      closing.length === 0
        ? "No open task in this repository."
        : `Approved: ${closing.join(", ")}. Run ${shipCommand(closing[0] as string)} for the closing step.`,
    ...(meant !== null ? { meant } : {}),
  })
}

async function overlapFieldForStage(
  ctx: Ctx,
  task: Task,
  stage: MoveState["stage"],
): Promise<{ shared_checkout_overlap?: SharedCheckoutOverlap }> {
  if (stage !== "implement" && stage !== "verify") return {}
  return sharedOverlapNotice(ctx, { id: task.repoId, root: task.repoRoot }, task.slug)
}

function compassMessage(
  task: Task,
  state: MoveState,
  chosen: ReturnType<typeof matchingStartRoute>,
  findingMessage: string | undefined,
  gateMode: GateMode | undefined,
): string {
  if (chosen === null) return findingMessage ?? messageOf(task, state, gateMode)
  return chosen.compact === true
    ? "Implement: Plan approved. Building directly from the Plan."
    : "Implement: Keep this conversation was chosen; this session builds it next."
}

/** What can be done now: the open review question first, without a brief this session has read. */
function offeredMoves(
  state: MoveState,
  readBrief: string | null,
  question: Awaited<ReturnType<typeof planReviewQuestionMove>>,
): Compass["moves"] {
  const moves = movesOf(state).filter(
    (move) => readBrief === null || move.command !== `qualitylayer brief ${readBrief}`,
  )
  if (question === null) return moves
  return [
    { command: question.then_do, does: "hear the answer to the review question", by: "person" },
    ...moves,
  ]
}

/** Where the approved Plan's build was sent, while it has not started: null once it has. */
async function chosenStartRoute(
  ctx: Ctx,
  task: Task,
  state: MoveState,
): Promise<ReturnType<typeof matchingStartRoute>> {
  if (state.stage !== "implement" || state.started) return null
  return matchingStartRoute(
    await readStart(ctx, task),
    await readGate(ctx, task),
    sessionKey(ctx.env),
  )
}

async function taskCompass(ctx: Ctx, task: Task, words: string): Promise<Result<Compass>> {
  const { state, open } = await moveStateOf(ctx, task)
  const findingQuestion =
    state.stage === "plan" && state.gate === "reviewed"
      ? await planReviewQuestionMove(ctx, task)
      : null
  const chosen = await chosenStartRoute(ctx, task, state)
  const briefed = briefStepOf(state)
  const briefSeen = briefed !== null && (await hasBriefBeenSeen(ctx, task, briefed))
  const waiting = waitingFor(state)
  const named = words.toLowerCase().includes(task.slug)
  const meant = words === "" || named ? null : (meantVerb(words, state) ?? startOf(words))
  const moves = offeredMoves(state, briefSeen ? briefed : null, findingQuestion)
  const gateMode = state.stage === "plan" ? await approvalsOf(ctx, task) : undefined
  const outside = outsideWaitOf(ctx, task, state, gateMode)
  const line =
    outside?.message ??
    (await freshHandoverMessage(ctx, task, state, chosen)) ??
    [compassMessage(task, state, chosen, findingQuestion?.message, gateMode), outside?.wait]
      .filter(Boolean)
      .join(" ")
  const plan = await planNotes(ctx, task, state, findingQuestion !== null)
  return ok({
    task: task.slug,
    title: await titleForAgent(ctx, task),
    ...(state.stage === "chat"
      ? { request: String((await readmeFrontmatter(ctx, task)).request ?? task.title) }
      : {}),
    step: flowStepOf(task.stage),
    stage: task.stage,
    pace: task.profile === "small" ? "fast" : "thorough",
    ...timeoutSignal(ctx),
    ...(await overlapFieldForStage(ctx, task, state.stage)),
    ...(state.stage === "verify" ? { mode: state.mode } : {}),
    ...(Object.keys(open).length > 0 ? { open } : {}),
    ...(waiting !== null ? { waiting_for: waiting } : {}),
    moves: [
      ...(outside === null ? moves : moves.map((move) => (isWaitMove(move) ? outside.move : move))),
      ...plan.moves,
    ],
    ...(briefed !== null ? { brief: `qualitylayer brief ${briefed}` } : {}),
    message: [line, ...plan.notes].join(" "),
    ...(meant !== null ? { meant } : {}),
  })
}

/**
 * `next [words]`: where the task is and what can be done now. Reads only. A word after it changes
 * nothing: the reply names the verb it meant.
 */
export async function compass(ctx: Ctx, rawWords = ""): Promise<Result<Compass>> {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  const words = stripInvocation(rawWords)
  const task = await resolveTask(ctx, repo.data, words)
  if (task === null) return noTaskCompass(ctx, repo.data, words)
  const outside = await outsideWorkflow(ctx, task)
  if (outside !== null) return outside
  if (task.type === "review") return ok(await reviewCompass(ctx, task))
  const reply = await withFactoryStage(ctx, task, await taskCompass(ctx, task, words))
  // While the person reads a stop, its page is named when it is missing or older than the code.
  return reply.ok ? ok({ ...reply.data, ...(await openPageFields(ctx, task)) }) : reply
}

/** The reply for a task of an earlier layout or an archived one; null when the task can go on. */
async function outsideWorkflow(ctx: Ctx, task: Task): Promise<Result<Compass> | null> {
  if (!isCurrentLayout(task))
    return ok({
      task: task.slug,
      step: null,
      stage: task.stage,
      moves: movesOf({ stage: "none" }),
      message: `${task.slug}: ${EARLIER_LAYOUT_REASON}`,
    })
  if (await isArchived(ctx, task))
    return err({
      code: "bad_args",
      message: `${task.slug} is archived. Restore it with qualitylayer task restore ${task.slug} before continuing.`,
    })
  return null
}

/** New words that name no verb ask for a new task: the command that starts it. */
function startOf(words: string): string | null {
  return words === "" || words.toLowerCase() === "status"
    ? null
    : `qualitylayer task start ${JSON.stringify(words)}`
}
