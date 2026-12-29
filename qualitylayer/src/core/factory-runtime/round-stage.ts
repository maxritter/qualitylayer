// One stage of a round: what it has open, a fresh agent for each try, and QualityLayer's own checks that
// say whether it is done. The agent never moves the run.

import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type {
  AgentUsage,
  ComponentCheckRecord,
  FactoryAutomationDef,
  FactoryRef,
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import { advance } from "../task/machine.ts"
import type { Task } from "../task/store.ts"
import { computeCandidateProofDigest } from "./candidate-digest.ts"
import type { Consent } from "./enabled-automations.ts"
import type { SuiteFact } from "./reducer.ts"
import type { Moves, RoundActions } from "./round-actions.ts"
import { approvalWord, howToApprove, withoutApproval } from "./round-approval.ts"
import { keptReport, REPORT_MAX, type RoundBrief, roundPrompt } from "./round-brief.ts"
import { type RoundAnswer, type RoundFolders, roundLimits, together } from "./round-contract.ts"
import { isRoundAgent, type RoundParts } from "./round-parts.ts"
import { changedIn, listedIn } from "./round-reading.ts"
import type { StageWork } from "./round-work.ts"
import { changeSchedulerEntry, readSchedulerEntry, type StageMemory } from "./scheduler-state.ts"
import { completeStage } from "./stage-complete.ts"
import { keepOnAttempt } from "./stage-reviews.ts"
import { pinnedRunOf } from "./stage-text.ts"

/** What a round was started for (`round.json` beside its task). */
export type RoundPlan = {
  ref: FactoryRef
  automationId: string
  /** The person's yes it started under; another one, or none, ends it. */
  consent: Consent
  /** Its private folder: one below it for each stage's agent. */
  root: string
  work: StageWork[]
  /** What the trigger saw change, marked as data; empty for a schedule alone. */
  changes: string
}

export type Round = {
  ctx: Ctx
  task: Task
  plan: RoundPlan
  automation: FactoryAutomationDef
  parts: RoundParts
  signal: AbortSignal
  /** Why the person's yes no longer covers what would run now, or null while it does. */
  refused: () => Promise<string | null>
  /** Where the person's commands run: the copy of their yes, made ready anew; throws with why it cannot be. */
  place: () => Promise<{ ctx: Ctx; root: string }>
  /** What it may still push, reply, review, approve and merge, over all its stages. */
  moves: Moves
  /** An agent or a check has worked in it: from then on stages without a `work` command run too. */
  worked: boolean
}

export type At = { run: ResolvedFactoryRun; stage: FactoryStageDef; attempt: StageAttemptRecord }

const TRIES = 2
const NOTHING = "Nothing to do."

type OwnRecord = Pick<ComponentCheckRecord, "stepId" | "outcome" | "reason">

/** What the round itself records of a stage, beside the factory's checks. */
const ownRecord = (own: OwnRecord, candidateDigest: string): ComponentCheckRecord => ({
  component: null,
  componentDigest: null,
  point: "suite",
  resultFormat: "exit-code",
  exitCode: null,
  summary: own.outcome === "failed" ? "Stopped" : "Not run",
  durationMs: 0,
  findings: [],
  findingsDropped: 0,
  notChecked: [],
  candidateDigest,
  ...own,
})

/** Ends a stage no agent finished without its checks: they judge an agent's work, and there is none. */
async function passOn(
  { ctx, task }: Round,
  { attempt }: At,
  how: { output: string; fact: SuiteFact; record?: OwnRecord },
): Promise<Result<unknown>> {
  const kept = await keepOnAttempt(ctx, task, attempt.attemptId, { output: how.output })
  if (!kept.ok) return kept
  const candidate = await computeCandidateProofDigest(ctx, task.repoRoot)
  const records = how.record ? [ownRecord(how.record, candidate.combinedDigest)] : []
  const moved = await advance(ctx, task, {
    inputId: `round:${attempt.attemptId}`,
    expectedRevision: kept.data.revision,
    event: {
      type: "suite.completed",
      attemptId: attempt.attemptId,
      records,
      candidate,
      fact: how.fact,
    },
  })
  return moved.ok ? ok(moved.run) : err({ code: "bad_args", message: moved.message })
}

async function foldersFor(root: string, name: string): Promise<RoundFolders> {
  const agent = join(root, name, "agent")
  const folders = {
    agent,
    requests: join(agent, "requests"),
    answers: join(root, name, "answers"),
    tmp: join(agent, "tmp"),
  }
  for (const dir of [folders.requests, folders.tmp, folders.answers])
    await mkdir(dir, { recursive: true, mode: 0o700 })
  return folders
}

const remember = ({ ctx, plan }: Round, stage: string, memory: StageMemory) =>
  changeSchedulerEntry(ctx, plan.ref, plan.automationId, (kept) => ({
    ...kept,
    stages: { ...kept.stages, [stage]: memory },
  }))

/** Whether a required check that has to be green is red on this attempt: only that is an agent's to fix. */
async function isRed({ ctx, task }: Round, { stage, attempt }: At): Promise<boolean> {
  const run = await pinnedRunOf(ctx, task)
  const steps = run?.pinnedSpec.suites[stage.suite ?? ""]?.steps ?? []
  const required = new Set(steps.filter((step) => step.required).map(({ id }) => id))
  const now = run?.attempts.find(({ attemptId }) => attemptId === attempt.attemptId)
  return (now?.checkRecords ?? []).some(
    ({ stepId, outcome }) => outcome === "failed" && required.has(stepId),
  )
}

/** The round's end once the person's yes no longer covers it; null while it does. */
const overBecause = async ({ refused }: Round) => {
  const message = await refused()
  return message === null ? null : err({ code: "bad_args", message })
}

/**
 * The stage's checks on what the agent left. Red with a try left, their words go to the next agent;
 * otherwise the stage ends, and what is red or could not run stays recorded so.
 */
async function settle(
  round: Round,
  at: At,
  { tries, last }: { tries: number; last: boolean },
): Promise<{ again: string } | Result<unknown>> {
  const { ctx, task } = round
  const { attemptId } = at.attempt
  const before = await overBecause(round)
  if (before) return before
  const suiteIn = round.place
  const goOn = `still open after ${tries} ${tries === 1 ? "try" : "tries"}.`
  const how = { attemptId, suiteIn, ...(last ? { notRun: goOn } : {}) }
  const done = await completeStage(ctx, task, how)
  if (done.ok || last) return done
  if (await isRed(round, at)) return (await overBecause(round)) ?? { again: done.error.message }
  // The person changed files meanwhile, or a check cannot run here: no agent can mend that.
  return completeStage(ctx, task, { attemptId, suiteIn, notRun: goOn })
}

/** Runs one agent, with the commands it may use open only as long as it works. */
async function ask(
  { ctx, task, parts, plan, automation, signal, refused }: Round,
  { run, stage }: At,
  given: {
    folders: RoundFolders
    actions: Awaited<ReturnType<RoundParts["actions"]>>
    prompt: string
    timeoutMs?: number
  },
): Promise<RoundAnswer> {
  const { folders, actions, prompt, timeoutMs } = given
  const binding = run.bindings[stage.worker]
  const agent = binding?.resolvedAgent ?? null
  if (!binding || !isRoundAgent(agent))
    return { ok: false, reason: `No agent for ${plan.automationId} here.`, usage: null }
  const mailbox = await parts.mailbox(folders, async (request) => {
    const why = await refused()
    return why === null ? actions.act(request) : { ok: false, text: `${why} End now.` }
  })
  try {
    return await parts.agent(ctx, {
      agent,
      model: binding.resolvedModel,
      effort: binding.resolvedEffort,
      checkoutRoot: task.repoRoot,
      folders,
      read: roundLimits(automation).read,
      prompt,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      signal,
    })
  } finally {
    await mailbox.close()
  }
}

/**
 * What the agent is told at first. The pull requests it may act on are those its stage's own `work`
 * command lists; for a stage without one, those of the whole round; and the ones the trigger saw change.
 */
async function prepare(round: Round, { run, stage }: At, found: StageWork | undefined) {
  const { ctx, task, plan, parts, automation, moves, place } = round
  const limits = roundLimits(automation)
  const folders = await foldersFor(plan.root, String(run.attempts.length))
  const texts = (found ? [found] : plan.work).filter(({ state }) => state !== "failed")
  const listed = [...texts.flatMap(({ text }) => listedIn(text)), ...changedIn(plan.changes)]
  const given = { checkoutRoot: task.repoRoot, commandsIn: place, limits, folders, listed, moves }
  const actions = await parts.actions(ctx, given)
  const entry = await readSchedulerEntry(ctx, plan.ref, plan.automationId)
  const brief: RoundBrief = {
    run,
    stage,
    help: parts.help(folders, limits),
    open: found?.state === "new" ? found.text : "",
    changes: plan.changes,
    last: entry?.stages?.[stage.id]?.report ?? "",
    refused: null,
    approve: "",
  }
  /** Each agent approves with a word of its own. */
  const promptWith = (word: string): string =>
    roundPrompt({ ...brief, approve: howToApprove(limits, word) })
  return { folders, actions, brief, promptWith }
}

/** What is kept of an agent's work: its last message, with what it approves done, and all that went out. */
async function reportOf(
  { refused }: Round,
  answer: RoundAnswer,
  { actions, word }: { actions: RoundActions; word: string },
): Promise<string> {
  const mayApprove = answer.ok && (await refused()) === null
  const not = mayApprove ? await actions.approveIn(answer.text, word) : []
  const said = answer.ok
    ? withoutApproval(answer.text, word).trim() || "No report."
    : `Not finished: ${answer.reason}`
  return keptReport(said, actions.done(), not)
}

/** An agent that stopped leaves the stage red where the factory has no other way for a red one. */
const stoppedFact = ({ to }: FactoryStageDef): SuiteFact =>
  to.some(({ fact }) => fact === undefined || fact === "always") &&
  !to.some(({ fact }) => fact === "suite.failed")
    ? "suite.failed"
    : "suite.incomplete"

async function workWithAgents(
  round: Round,
  at: At,
  found: StageWork | undefined,
): Promise<Result<unknown>> {
  const { ctx, task } = round
  const { stage, attempt } = at
  const { attemptId, startedAt } = attempt
  const { maxAttempts = TRIES, maxMinutes } = stage.guardrails ?? {}
  const until = maxMinutes === undefined ? null : startedAt + maxMinutes * 60_000
  const { folders, actions, brief, promptWith } = await prepare(round, at, found)
  let usage: AgentUsage | null = null
  try {
    for (let tries = 1; ; tries++) {
      const timeoutMs = until === null ? undefined : Math.max(1, until - ctx.clock.now())
      const word = approvalWord()
      const prompt = promptWith(word)
      const answer = await ask(round, at, { folders, actions, prompt, timeoutMs })
      usage = together(usage, answer.usage)
      const output = await reportOf(round, answer, { actions, word })
      const kept = await keepOnAttempt(ctx, task, attemptId, { output, ...(usage && { usage }) })
      if (!kept.ok) return kept
      // Not remembered as seen: the next round takes the same work up again.
      if (!answer.ok)
        return await passOn(round, at, {
          output,
          fact: stoppedFact(stage),
          record: { stepId: "agent", outcome: "failed", reason: answer.reason },
        })
      const last = tries >= maxAttempts || (until !== null && ctx.clock.now() >= until)
      const settled = await settle(round, at, { tries, last })
      if ("again" in settled) {
        brief.refused = { why: settled.again, report: output.slice(0, REPORT_MAX) }
        continue
      }
      if (settled.ok)
        await remember(round, stage.id, {
          seen: found?.digest ?? "",
          report: output.slice(0, REPORT_MAX),
        })
      return settled
    }
  } finally {
    await actions.close()
  }
}

/** Works the stage the run stands on and moves the run past it. */
export async function workStage(round: Round, at: At): Promise<Result<unknown>> {
  const { ctx, task, plan } = round
  const { stage, attempt } = at
  const found = plan.work.find((work) => work.stage === stage.id)
  if (found?.state === "failed")
    return passOn(round, at, {
      output: `Not run: ${found.text}`,
      fact: "suite.incomplete",
      record: { stepId: "work", outcome: "unavailable", reason: found.text },
    })
  // A stage its checks sent the run back to has work, whatever was open before the round.
  const due =
    attempt.visit > 1 || (found ? found.state === "new" : round.worked || plan.work.length === 0)
  if (!due) return passOn(round, at, { output: NOTHING, fact: "suite.passed" })
  round.worked = true
  if (stage.surface !== "checks") return workWithAgents(round, at, found)
  const { attemptId } = attempt
  const notRun = "this stage only checks."
  return completeStage(ctx, task, { attemptId, suiteIn: round.place, notRun })
}
