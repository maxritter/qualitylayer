// `check steps`: one call proves every task card and Done means step whose pass is missing or older than
// the code. Each runs the command it ran last; steps with the same command share one run. Cards go
// through the task's check lock, one by one; the steps' commands run a few at once, and one that fails
// beside others runs again alone, so a port or a build folder they share never counts against the code.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { proofOf } from "../acceptance.ts"
import { type CommandRunner, shellRunner } from "../checks.ts"
import type { ProofStep } from "../docs/proof-list.ts"
import { selectedReviewCandidate } from "../review-candidate.ts"
import {
  CHECK_STEPS,
  checkedSteps,
  greenChecks,
  readStepRuns,
  type StepRun,
} from "../step-proof.ts"
import type { Task } from "../task/store.ts"
import { checkCards, type StepsReply } from "./check-cards.ts"
import {
  attemptStep,
  codeNow,
  commandOf,
  pictureBuilds,
  pictureCommand,
  recordStep,
  type StepAttempt,
  unprovenSteps,
} from "./steps.ts"

/** How many of the steps' commands run at once. */
const LANES = 3

/** What a step without a command of its own lacks, and the move that proves it. */
const needOf = (id: string, pictured: boolean, shown: boolean): StepsReply["needs"][number] => ({
  what: pictured ? `${id}'s picture is older than the code` : `${id} has no command for this code`,
  move:
    pictured || shown ? pictureCommand(id) : `qualitylayer check step ${id} -- <program> <args…>`,
})

/** The steps due by the command that proves them; the rest are named as standing or unnamed. */
async function dueSteps(
  ctx: Ctx,
  task: Task,
  reply: StepsReply,
): Promise<Map<string, ProofStep[]>> {
  const now = await codeNow(ctx, task)
  const runs = await readStepRuns(ctx, task)
  const steps = checkedSteps(await proofOf(ctx, task))
  const fresh = (run: StepRun) => now.code !== null && run.code === now.code
  const standing = greenChecks(
    steps,
    runs.map((run) => (fresh(run) ? run : { ...run, revision: null })),
    now.revision ?? "",
  )
  const open = await unprovenSteps(ctx, task)
  const pictures = await pictureBuilds(ctx, task)
  const due = new Map<string, ProofStep[]>()
  for (const step of steps) {
    const command = await commandOf(ctx, task, step)
    if (standing.has(step.id)) reply.stood.push(step.id)
    else if (command !== "") due.set(command, [...(due.get(command) ?? []), step])
    else {
      const missing = open.find(({ id }) => id === step.id)
      const ran = runs.some((run) => run.step === step.id)
      // A step the Plan proves by a picture has its proof while the picture shows this code.
      const pictured = missing === undefined && !ran
      if (pictured && now.revision !== null && pictures.get(step.id)?.has(now.revision))
        reply.stood.push(step.id)
      else reply.needs.push(needOf(step.id, pictured, missing?.shown === true))
    }
  }
  return due
}

async function runDueSteps(ctx: Ctx, task: Task, runner: CommandRunner, reply: StepsReply) {
  const due = await dueSteps(ctx, task, reply)
  const record = async (command: string, attempt: StepAttempt) => {
    const steps = due.get(command) ?? []
    const { step, ...rest } = await recordStep(ctx, task, steps, command, attempt)
    const passed = rest.passed && !attempt.moved
    reply.ran.push({ proves: step, ...rest, passed })
  }
  const queue = [...due.keys()]
  const alone: string[] = []
  const lane = async () => {
    for (let command = queue.shift(); command !== undefined; command = queue.shift()) {
      const attempt = await attemptStep(ctx, task, command, runner)
      const clean = attempt.ran.exit === 0 && !attempt.moved
      if (clean || due.size === 1 || attempt.ran.timedOut) await record(command, attempt)
      else alone.push(command)
    }
  }
  await Promise.all(Array.from({ length: LANES }, lane))
  for (const command of alone) await record(command, await attemptStep(ctx, task, command, runner))
}

function wordsOf({ ran, stood, needs }: StepsReply): string {
  const red = ran.filter(({ passed }) => !passed).map(({ proves }) => proves)
  const parts = [
    ran.length > 0
      ? `Ran ${ran.length} command${ran.length === 1 ? "" : "s"}: ${red.length === 0 ? "all green" : `not proven: ${red.join(", ")}`}.`
      : "Nothing had to run.",
    stood.length > 0 && `${stood.length} still stood on this code.`,
    needs.length > 0 && "`needs` names what cannot run by itself, with the move that proves it.",
    red.length > 0 &&
      `Fix the code, then run \`${CHECK_STEPS}\` again: what passed runs again only when the code moved.`,
  ]
  return parts.filter(Boolean).join(" ")
}

export async function runCheckSteps(
  ctx: Ctx,
  task: Task,
  runner: CommandRunner = shellRunner,
): Promise<Result<StepsReply>> {
  const candidate = task.stage === "verify" ? await selectedReviewCandidate(ctx, task) : null
  if (candidate) task = { ...task, repoRoot: candidate.choice.checkout }
  const reply: StepsReply = { passed: false, ran: [], stood: [], needs: [], message: "" }
  await checkCards(ctx, task, runner, reply)
  await runDueSteps(ctx, task, runner, reply)
  const passed = reply.needs.length === 0 && reply.ran.every((check) => check.passed)
  return ok({ ...reply, passed, message: wordsOf(reply) })
}
