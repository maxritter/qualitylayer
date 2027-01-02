// The person's decisions on a factory's own stages, by command: `gate decide` at a stage's gate,
// `factory retry` for a stage that used up its fix rounds, `ship skip` at a publication. The App's
// buttons end in the same functions (server/stage-decisions.ts).

import { randomUUID } from "node:crypto"
import type { ReducerResult } from "../../core/engine-client/contract.ts"
import { ownStagePayload } from "../../core/factory-runtime/stage-compass.ts"
import {
  type StageGateHold,
  stageBlocked,
  stageGateHold,
  standardSurface,
} from "../../core/factory-runtime/stage-hold.ts"
import { pinnedRunOf } from "../../core/factory-runtime/stage-text.ts"
import { hasFeedback } from "../../core/gate/comment-round.ts"
import type { LedPart } from "../../core/handoff/part-lead.ts"
import { stageWords } from "../../core/integrations/ticket-file.ts"
import { compass } from "../../core/next/compass.ts"
import { typedAs } from "../../core/run/asked-to-loosen.ts"
import { mentions } from "../../core/run/names-in-words.ts"
import { askableSince } from "../../core/ship/publish-gate.ts"
import { stagePublication } from "../../core/ship/publish-text.ts"
import { appendEvent, type Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { decideStageGate, leavePublication, recoverStage } from "../../server/stage-decisions.ts"
import { type Decision, personDecides } from "./person-words.ts"
import { requireOwnTask, requireTask, strictArgs, withTask } from "./shared.ts"

const bad = (message: string) => err({ code: "bad_args", message })

export const RETRY_USAGE =
  'qualitylayer factory retry [<task>] [--back] --asked "<the person\'s words>"   (a stage that used up its fix rounds runs again; --back fixes once more in the stage before it)'
export const SKIP_USAGE =
  "qualitylayer ship skip --asked \"<the person's words>\"   (at a factory's publish step: go on without a pull request)"

/** "Approve the root cause": whether the words approve this very stage by its name. */
const approvesStage = (words: string, stage: string): boolean =>
  ["approve", "approved"].some((verb) =>
    ["", "the ", "this "].some((the) => mentions(words, `${verb} ${the}${stage}`)),
  )

/** Why an approval that names another stage of the factory is none for the one that waits; else null. */
export async function approvesAnother(ctx: Ctx, task: Task, words: string): Promise<string | null> {
  const run = await pinnedRunOf(ctx, task)
  const waits = run?.attempts.at(-1)?.stageId
  if (!run || !waits) return null
  const { stages } = run.pinnedSpec.blueprint
  // Where nobody approves anything, an approval said again belongs to the stage before.
  if (stages[waits]?.gateOrder.length === 0) return null
  const label = stages[waits]?.displayName ?? waits
  const other = Object.values(stages).find(
    ({ id, displayName, gateOrder }) =>
      id !== waits && gateOrder.length > 0 && approvesStage(words, displayName),
  )
  return other && !approvesStage(words, label)
    ? `The person approved ${other.displayName}, and ${label} waits now. Show them ${label} and ask about that.`
    : null
}

/** The task as the decision left it: the factory's own stage at work, or the Standard step with its words. */
async function nextReply(ctx: Ctx, task: Task, lead: string): Promise<Result<unknown>> {
  const found = await requireTask(ctx)
  const now = found.ok ? found.data : task
  const own = await ownStagePayload(ctx, now, lead)
  if (own !== null) return ok(own)
  const next = await compass(ctx)
  if (!next.ok) return next
  const run = await pinnedRunOf(ctx, now)
  const instructions = await stageWords(ctx, now, run)
  const message = `${lead}\n\n${next.data.message}`
  return ok({ ...next.data, message, ...(instructions === "" ? {} : { instructions }) })
}

/** What the session that recorded the words does next; at a terminal the task's agent was woken. */
const decided = (ctx: Ctx, task: Task, lead: string, atTerminal: boolean) =>
  atTerminal ? ok({ task: task.slug, message: lead }) : nextReply(ctx, task, lead)

/** Record the decision once it is proven the person's, then say what comes next. */
async function passOn(
  ctx: Ctx,
  task: Task,
  proof: Decision,
  decision: {
    save: (atTerminal: boolean) => Promise<ReducerResult>
    lead: (run: ResolvedFactoryRun) => string
  },
): Promise<Result<unknown>> {
  const said = await personDecides(ctx, task, proof)
  if (!said.ok) return said
  // The part of a large change is not this session's work: its own agent is woken, as from a terminal.
  const atTerminal = said.data === null || Boolean(proof.part)
  const saved = await decision.save(atTerminal)
  if (!saved.ok) return bad(saved.message)
  // The run's record holds the decision; the message it rests on stays in the task's history.
  if (said.data !== null)
    await appendEvent(ctx, task, { event: "decided_in_chat", asked: said.data.message })
  return decided(ctx, task, decision.lead(saved.run), atTerminal)
}

/** The same in a background run, which has nobody to ask: its agent decides. */
const recoverAlone: typeof passOn = async (ctx, task, _proof, decision) => {
  const saved = await decision.save(false)
  return saved.ok ? decided(ctx, task, decision.lead(saved.run), false) : bad(saved.message)
}

/** Why this stage takes no approval now; null when it waits for one. */
function noApproval(hold: StageGateHold): string | null {
  return hold.gate.kind === "publish"
    ? `${hold.stage.displayName} waits for its pull request, not an approval. The person creates it in the App, or goes on without one: ${SKIP_USAGE}`
    : null
}

/** `gate decide` at a gate its stage's own page takes; null when no stage of the factory's own waits. */
export async function decideOwnStage(
  ctx: Ctx,
  task: Task,
  args: string[],
  asked: string | undefined,
  part: LedPart | null = null,
): Promise<Result<unknown> | null> {
  const run = await pinnedRunOf(ctx, task)
  const blocked = stageBlocked(run)
  if (blocked !== null && !standardSurface(blocked.stage))
    return bad(
      `${blocked.stage.displayName} used up its fix rounds, so there is nothing to approve. The person lets it go on: ${RETRY_USAGE}`,
    )
  const hold = stageGateHold(run)
  if (run === null || hold === null) return null
  const refused = noApproval(hold)
  return refused === null ? decideHold(ctx, task, { run, hold, args, asked, part }) : bad(refused)
}

async function decideHold(
  ctx: Ctx,
  task: Task,
  given: {
    run: ResolvedFactoryRun
    hold: StageGateHold
    args: string[]
    asked: string | undefined
    part: LedPart | null
  },
): Promise<Result<unknown>> {
  const { run, hold, args, asked, part } = given
  const { stage, attempt, gate } = hold
  const label = stage.displayName
  const [verb = "", ...words] = args
  const approving = verb === "approve" || verb === "approved"
  const remark = words.join(" ").trim()
  if (!approving && (verb !== "changes" || (!remark && !(await hasFeedback(ctx, task, stage)))))
    return bad(
      'usage: qualitylayer gate decide approve | changes "<remark>" --asked "<the person\'s words>"',
    )
  return passOn(
    ctx,
    task,
    {
      quote: asked ?? (approving ? undefined : remark),
      since: run.updatedAt,
      what: approving ? `approves ${label}` : `sends ${label} back`,
      command: typedAs(["gate", "decide", ...args]),
      part,
    },
    {
      save: (wake) =>
        decideStageGate(ctx, task, {
          expectedRevision: run.revision,
          inputId: randomUUID(),
          gateKey: {
            runId: run.runId,
            attemptId: attempt.attemptId,
            gateId: gate.gateId,
            revisionDigest: gate.revisionDigest,
            candidateDigest: attempt.candidate?.combinedDigest ?? null,
          },
          decision: approving ? "approved" : "changes-requested",
          decidedBy: "cli",
          ...(approving || !remark ? {} : { remark }),
          wake,
        }),
      lead: () => (approving ? `${label} is approved.` : `${label} goes back with the feedback.`),
    },
  )
}

/** `factory retry [<task>] [--back] --asked "<words>"`. */
export async function retryStageCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, RETRY_USAGE, { values: ["asked"], switches: ["back"] })
  if (!parsed.ok) return parsed
  const { words, values, on } = parsed.data
  const scoped = words[0] ? withTask(ctx, words[0]) : ctx
  const found = await requireTask(scoped)
  if (!found.ok) return found
  const task = found.data
  const run = await pinnedRunOf(scoped, task)
  const blocked = stageBlocked(run)
  if (run === null || blocked === null)
    return bad("No stage of this task has used up its fix rounds. Run `qualitylayer next`.")
  const label = blocked.stage.displayName
  const goOn = run.pinnedSpec.background ? recoverAlone : passOn
  return goOn(
    scoped,
    task,
    {
      quote: values.asked,
      since: run.updatedAt,
      what: `lets ${label} go on`,
    },
    {
      save: (wake) =>
        recoverStage(scoped, task, {
          expectedRevision: run.revision,
          inputId: randomUUID(),
          attemptId: blocked.attempt.attemptId,
          action: on("back") ? "back" : "retry-stage",
          wake,
        }),
      lead: (after) => {
        const now = run.pinnedSpec.blueprint.stages[after.executingStageId ?? ""]?.displayName
        return now === undefined || now === label
          ? `${label} runs again.`
          : `${label} goes back to ${now} for one more round.`
      },
    },
  )
}

/** `ship skip --asked "<words>"`. */
export async function shipSkipCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, SKIP_USAGE, { values: ["asked"], max: 0 })
  if (!parsed.ok) return parsed
  const found = await requireOwnTask(ctx)
  if (!found.ok) return found
  const task = found.data
  const run = await pinnedRunOf(ctx, task)
  const attempt = run?.attempts.find((entry) => entry.attemptId === run.executingAttemptId)
  const gate = attempt?.gates.find((entry) => entry.state === "pending")
  if (run === null || !stagePublication(run) || !attempt || !gate)
    return bad("No publish step waits in this task. Run `qualitylayer next`.")
  return passOn(
    ctx,
    task,
    {
      quote: parsed.data.values.asked,
      since: (await askableSince(ctx, task)) ?? run.updatedAt,
      what: "goes on without a pull request",
    },
    {
      save: () =>
        leavePublication(ctx, task, {
          expectedRevision: run.revision,
          inputId: randomUUID(),
          attemptId: attempt.attemptId,
          gateId: gate.gateId,
          // Nothing is published: a round without a recorded tree still names what was declined.
          approvedHeadDigest: attempt.candidate?.combinedDigest ?? gate.revisionDigest,
          decidedBy: "cli",
        }),
      lead: () => `${attempt.stageLabel} goes on without a pull request.`,
    },
  )
}
