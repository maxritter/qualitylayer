// `check steps`: one call proves every task card and Done means step whose pass is missing or older than
// the code, or only those it names. Each runs the command it ran last; steps with the same command share
// one run. The cards go through the task's check lock one by one, beside a few of the steps' commands. What
// fails beside others runs again alone, so a port or a build folder they share never counts against the code.
//
// A pass is older than the code as soon as any file of the task changed: no record says which files a
// command reads, so none is guessed. It stands where every file of the checkout is what it was when the
// command ran, also after a commit or in the worktree the build moved to.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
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
  saveStepRuns,
} from "../step-proof.ts"
import type { Task } from "../task/store.ts"
import {
  type CardOutcome,
  cardsToCheck,
  checkCard,
  type DueCard,
  type StepsReply,
  withCards,
} from "./check-cards.ts"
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

/** How much runs at once: the steps' commands, and the cards as one of them. */
const LANES = 3

/** What a call was asked for: everything, or the cards and steps it names. */
type Asked = (id: string) => boolean

/** What a step without a command of its own lacks, and the move that proves it. */
const needOf = (id: string, pictured: boolean, shown: boolean): StepsReply["needs"][number] => ({
  what: pictured ? `${id}'s picture is older than the code` : `${id} has no command for this code`,
  move:
    pictured || shown ? pictureCommand(id) : `qualitylayer check step ${id} -- <program> <args…>`,
})

/**
 * Every step's last run, one on these very files as a run of the code as it is now. That is recorded, so
 * the pass counts wherever it is read: with the time and the output of the run it was.
 */
async function runsNow(ctx: Ctx, task: Task, now: StepAttempt["on"]): Promise<StepRun[]> {
  const latest = new Map((await readStepRuns(ctx, task)).map((run) => [run.step, run]))
  if (now.revision === null || now.code === null || now.content === null)
    return [...latest.values()]
  const same = [...latest.values()].filter(
    ({ exit, content, revision, code }) =>
      exit === 0 && content === now.content && (revision !== now.revision || code !== now.code),
  )
  const kept = same.map((run) => ({ ...run, ...now }))
  if (kept.length > 0) await saveStepRuns(ctx, task, kept)
  for (const run of kept) latest.set(run.step, run)
  return [...latest.values()]
}

/** The steps due by the command that proves them; the rest are named as standing, older or unnamed. */
async function dueSteps(
  ctx: Ctx,
  task: Task,
  asked: Asked,
  reply: StepsReply,
): Promise<Map<string, ProofStep[]>> {
  const now = await codeNow(ctx, task)
  const runs = await runsNow(ctx, task, now)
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
    else if (command !== "" && asked(step.id)) due.set(command, [...(due.get(command) ?? []), step])
    else if (command !== "") reply.older.push(step.id)
    else {
      const missing = open.find(({ id }) => id === step.id)
      const ran = runs.some((run) => run.step === step.id)
      // A step the Plan proves by a picture has its proof while the picture shows this code.
      const pictured = missing === undefined && !ran
      if (pictured && now.revision !== null && pictures.get(step.id)?.has(now.revision))
        reply.stood.push(step.id)
      else if (!asked(step.id)) reply.older.push(step.id)
      else reply.needs.push(needOf(step.id, pictured, missing?.shown === true))
    }
  }
  return due
}

type StepRan = StepsReply["ran"][number]

/**
 * The cards and the steps' commands, a few at once, each recorded as it ends, so a call that was cut off
 * goes on where it stopped. What failed beside something else runs again alone. The reply keeps the Plan's
 * order: the cards, then the steps.
 */
async function runDue(
  ctx: Ctx,
  task: Task,
  due: { cards: DueCard[]; steps: Map<string, ProofStep[]> },
  runner: CommandRunner,
): Promise<{ cards: CardOutcome[]; steps: StepRan[] }> {
  const cards = new Map<DueCard, CardOutcome>()
  const steps = new Map<string, StepRan>()
  const alone: string[] = []
  const attempt = (command: string) => attemptStep(ctx, task, command, runner)
  const record = async (command: string, done: StepAttempt) => {
    const { step, ...rest } = await recordStep(
      ctx,
      task,
      due.steps.get(command) ?? [],
      command,
      done,
    )
    steps.set(command, { proves: step, ...rest, passed: rest.passed && !done.moved })
  }
  const allCards = async () => {
    for (const card of due.cards) cards.set(card, await checkCard(ctx, task, card, runner))
  }
  const single = due.cards.length === 0 && due.steps.size === 1
  const stepBeside = async (command: string) => {
    const done = await attempt(command)
    const clean = done.ran.exit === 0 && !done.moved
    if (clean || single || done.ran.timedOut) await record(command, done)
    else alone.push(command)
  }
  const queue = [allCards, ...[...due.steps.keys()].map((command) => () => stepBeside(command))]
  const lane = async () => {
    for (let run = queue.shift(); run !== undefined; run = queue.shift()) await run()
  }
  await Promise.all(Array.from({ length: LANES }, lane))
  for (const [card, { red }] of cards)
    if (red && due.steps.size > 0) cards.set(card, await checkCard(ctx, task, card, runner))
  for (const command of alone) await record(command, await attempt(command))
  return {
    cards: [...cards.values()],
    steps: [...due.steps.keys()].flatMap((command) => steps.get(command) ?? []),
  }
}

function wordsOf({ ran, stood, older, needs }: StepsReply): string {
  const red = ran.filter(({ passed }) => !passed).map(({ proves }) => proves)
  const again = red.join(" ").replaceAll(",", "")
  const parts = [
    ran.length > 0
      ? `Ran ${ran.length} command${ran.length === 1 ? "" : "s"}: ${red.length === 0 ? "all green" : `not proven: ${red.join(", ")}`}.`
      : "Nothing had to run.",
    stood.length > 0 && `${stood.length} still stood on this code.`,
    older.length > 0 &&
      `Not named in this call, and older than the code or never run: ${older.join(", ")}.`,
    needs.length > 0 && "`needs` names what cannot run by itself, with the move that proves it.",
    red.length > 0 &&
      `Fix the code, then prove only what the fix affects: \`${CHECK_STEPS} ${again}\`, with any other card or step it reaches.`,
  ]
  return parts.filter(Boolean).join(" ")
}

/** `only` names the cards and steps to prove: those the agent judges a fix affects. None names all. */
export async function runCheckSteps(
  ctx: Ctx,
  task: Task,
  only: readonly string[] = [],
  runner: CommandRunner = shellRunner,
): Promise<Result<StepsReply>> {
  const candidate = task.stage === "verify" ? await selectedReviewCandidate(ctx, task) : null
  if (candidate) task = { ...task, repoRoot: candidate.choice.checkout }
  const asked: Asked = (id) => only.length === 0 || only.includes(id)
  const cards = await cardsToCheck(ctx, task)
  const planned = checkedSteps(await proofOf(ctx, task))
  const known = [...cards.map(({ card }) => card.id), ...planned.map(({ id }) => id)]
  const unknown = only.filter((id) => !known.includes(id))
  if (unknown.length > 0)
    return err({
      code: "bad_args",
      message: `This call cannot run ${unknown.join(", ")}. It takes ${known.join(", ")}: the cards with a check and the steps of the Plan's Done means.`,
    })
  const reply: StepsReply = { passed: false, ran: [], stood: [], older: [], needs: [], message: "" }
  const steps = await dueSteps(ctx, task, asked, reply)
  const due = { cards: cards.filter(({ card }) => asked(card.id)), steps }
  const done = await runDue(ctx, task, due, runner)
  const proven = withCards(done.cards, reply)
  const ran = [...proven.ran, ...done.steps]
  const passed = proven.needs.length === 0 && ran.every((check) => check.passed)
  const result = { ...proven, ran, passed }
  return ok({ ...result, message: wordsOf(result) })
}
