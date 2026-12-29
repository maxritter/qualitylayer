// The build proves the Done means steps once itself (plan §3.6b): `check step A<n>` runs a step's
// command on the built tree and records its exit code, with the output under `records/`. `build done`
// reads these records: a step that never ran green is `missing`, so the fresh reviewer is never the
// first to run it.

import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { proofOf } from "../acceptance.ts"
import { type CommandRunner, checkTimeoutMs, type Ran, shellRunner } from "../checks.ts"
import { checkKeys } from "../checks-keys.ts"
import { sectionText } from "../docs/build-log.ts"
import { backticked } from "../docs/commands.ts"
import { agentFileOf, RECORDS_DIR } from "../docs/names.ts"
import { proofOrderLineOf } from "../docs/outline-proof-order.ts"
import type { ProofStep } from "../docs/proof-list.ts"
import { plannedPaths } from "../gate/build-paths.ts"
import { buildRevision, fileRevision } from "../gate/revision.ts"
import { checkoutContent } from "../git/checkout-content.ts"
import { approvedCheckouts } from "../git/implement-repository.ts"
import { readPlaces } from "../git/repository-places.ts"
import { revisionPaths } from "../git/revision-paths.ts"
import { leftRunningWords } from "../left-running.ts"
import { screenRows } from "../review/screens-store.ts"
import { selectedReviewCandidate } from "../review-candidate.ts"
import { shellQuote } from "../shell.ts"
import { readStepRuns, recordsBeforeMove, type StepRun, saveStepRuns } from "../step-proof.ts"
import { appendEvent, type Task } from "../task/store.ts"

/**
 * The command the build named for a step on its *Proof order* line, "" without one. The Plan's Action
 * is prose (plan §3.6b: "the build turns it into a command"): its backticked `--lines` or `one\ntwo`
 * are words, and run as a shell line they only fail.
 */
async function proofOrderCommand(ctx: Ctx, task: Task, id: string): Promise<string> {
  const path = join(task.dir, agentFileOf("implement"))
  if (!(await ctx.fs.exists(path))) return ""
  const order = sectionText(await ctx.fs.readFile(path), "Proof order")
  const line = order.split("\n").find((row) => proofOrderLineOf(row)?.ids.includes(id))
  return backticked(line ?? "")
    .filter((word) => !/^A\d+$/i.test(word))
    .join(" && ")
}

/**
 * The command a step ran last, else the one on its *Proof order* line; "" when neither names one for
 * the step as the Plan words it now. One that names a folder the work has left would prove old code.
 */
export async function commandOf(ctx: Ctx, task: Task, step: ProofStep): Promise<string> {
  const runs = [
    ...(await recordsBeforeMove<StepRun>(ctx, task, "step-runs.json")),
    ...(await readStepRuns(ctx, task)),
  ]
  const last = runs.findLast((run) => run.step === step.id)
  if (last?.asked !== undefined && last.asked !== step.text) return ""
  const command = last?.command ?? (await proofOrderCommand(ctx, task, step.id))
  const places = Object.entries(await readPlaces(ctx, task)).filter(([from, at]) => from !== at)
  const elsewhere = places.reduce((words, [, at]) => words.replaceAll(at, ""), command)
  return places.some(([from]) => elsewhere.includes(from)) ? "" : command
}

/** A step of the Plan's Done means nothing has shown yet; `shown` where the Plan proves it by a picture. */
export type UnprovenStep = { id: string; text: string; shown?: true }

export const pictureCommand = (step: string): string =>
  `qualitylayer evidence shot <screen> --url <loopback URL> --run <id> --mode scripted --step ${step}`

const BY_PICTURE = /^[*_\s]*by\s+(?:an?\s+)?(?:screenshot|picture)s?\b/i

/** The builds each step has a recorded picture of. */
export async function pictureBuilds(ctx: Ctx, task: Task): Promise<Map<string, Set<string>>> {
  const builds = new Map<string, Set<string>>()
  for (const row of await screenRows(ctx, task))
    if (row.kind === "picture" && row.file !== null && row.step)
      builds.set(row.step, (builds.get(row.step) ?? new Set()).add(row.buildRevision))
  return builds
}

/**
 * The Plan's Done means steps whose latest recorded run is not green, in the Plan's order. Where the
 * point says it is proven by a screenshot, a picture recorded for the step is its run: a command could
 * only say that the file exists. Verify's reviewer judges what it shows.
 */
export async function unprovenSteps(ctx: Ctx, task: Task): Promise<UnprovenStep[]> {
  const { steps, points } = await proofOf(ctx, task)
  if (steps.length === 0) return []
  const latest = new Map<string, StepRun>()
  for (const run of await readStepRuns(ctx, task)) latest.set(run.step, run)
  const pictured = await pictureBuilds(ctx, task)
  const byPicture = new Set(points.filter(({ how }) => BY_PICTURE.test(how)).map(({ n }) => n))
  return steps.flatMap(({ id, text, points: proves }) => {
    const shown = proves.some((n) => byPicture.has(n))
    if (latest.get(id)?.exit === 0 || (shown && pictured.has(id))) return []
    return [{ id, text, ...(shown ? { shown } : {}) }]
  })
}

export type StepReply = {
  step: string
  command: string
  exit: number | null
  passed: boolean
  log: string
  timed_out?: true
  /** What the exit code alone does not say: the code moved meanwhile, or a program was left running. */
  note?: string
}

/** One argument for the shell the runner starts, taken literally. */
const quoted = (word: string): string =>
  process.platform === "win32"
    ? /[\s"&|<>^%]/.test(word)
      ? `"${word.replaceAll('"', '""')}"`
      : word
    : /^[\w@%+=:,./-]+$/.test(word)
      ? word
      : shellQuote(word)

/**
 * The command line for the words after `--`: one word is a shell line as written; several are an
 * argv, each quoted so the program receives exactly what the agent's shell passed.
 */
export function stepCommandLine(given: string | readonly string[]): string {
  if (typeof given === "string") return given.trim()
  return given.length === 1 ? (given[0] ?? "").trim() : given.map(quoted).join(" ")
}

/** Why no command ran: the Action names one that is never run on its own, or it holds only words. */
function noCommandWords(step: Pick<ProofStep, "id" | "action">): string {
  const [command, ...more] = backticked(step.action)
  const only = command !== undefined && more.length === 0 && step.action.trim() === `\`${command}\``
  return only
    ? `Name the command after \`--\`: qualitylayer check step ${step.id} -- ${command}. The Plan's Action is not run on its own.`
    : `Name the command that proves ${step.id} after \`--\`: qualitylayer check step ${step.id} -- <program> <args…> (each argument reaches it as given).`
}

/** What a step's run rests on, as it is now. */
type CodeNow = Required<Pick<StepRun, "revision" | "code" | "content">>

/** Every file of these checkouts and each input the Plan names outside them; null while one cannot be read. */
async function contentOf(ctx: Ctx, task: Task, others: string[]): Promise<string | null> {
  const { external } = revisionPaths(task.repoRoot, (await plannedPaths(ctx, task)) ?? [])
  const held = await Promise.all([
    ...[task.repoRoot, ...others].map((root) => checkoutContent(ctx, root)),
    ...external.map((path) => fileRevision(ctx, path)),
  ])
  return held.includes(null) ? null : held.join(":")
}

/**
 * The build's revision, and beside it every file the task edited though no card names it and every
 * checkout of the Plan's other repositories. A value that cannot be read is null and proves nothing.
 */
export async function codeNow(ctx: Ctx, task: Task): Promise<CodeNow> {
  const others = approvedCheckouts(ctx, task).then((all) => all.map(({ root }) => root))
  const [revision, own, second, content] = await Promise.all([
    buildRevision(ctx, task).catch(() => null),
    checkKeys(ctx, task, ""),
    others.then((all) => Promise.all(all.map((root) => fileRevision(ctx, root)))).catch(() => null),
    others.then((all) => contentOf(ctx, task, all)).catch(() => null),
  ])
  return {
    revision,
    code: own !== null && second !== null ? [own.inputs, ...second].join(":") : null,
    content: own !== null && content !== null ? `${own.tools}:${content}` : null,
  }
}

/** A finished command and the code it ran on; what moved while it ran is null there. */
export type StepAttempt = { ran: Ran; on: CodeNow; moved: boolean }

/** Run a step's command in the checkout; nothing is recorded yet. */
export async function attemptStep(
  ctx: Ctx,
  task: Task,
  command: string,
  runner: CommandRunner,
): Promise<StepAttempt> {
  const before = await codeNow(ctx, task)
  const ran = await runner(command, task.repoRoot, checkTimeoutMs(ctx))
  const after = await codeNow(ctx, task)
  const on = {
    revision: after.revision === before.revision ? before.revision : null,
    code: after.code === before.code ? before.code : null,
    content: after.content === before.content ? before.content : null,
  }
  return { ran, on, moved: on.revision !== before.revision || on.code !== before.code }
}

/** Record one run for every step it proves, each with its own copy of the output. */
export async function recordStep(
  ctx: Ctx,
  task: Task,
  steps: readonly Pick<ProofStep, "id" | "text">[],
  command: string,
  { ran, on, moved }: StepAttempt,
): Promise<StepReply> {
  const candidate = task.stage === "verify" ? await selectedReviewCandidate(ctx, task) : null
  const suffix = candidate ? `-candidate-${candidate.id.slice(0, 12)}` : ""
  const logOf = (id: string) => `${RECORDS_DIR}/step-${id}${suffix}.txt`
  const ids = steps.map(({ id }) => id)
  await ctx.fs.mkdir(join(task.dir, RECORDS_DIR))
  for (const id of ids)
    await ctx.fs.writeFile(
      join(task.dir, logOf(id)),
      `$ ${command}\n${ran.output}${ran.output.endsWith("\n") ? "" : "\n"}exit ${ran.exit ?? "at the time limit"}\n`,
    )
  const at = ctx.clock.now()
  await saveStepRuns(
    ctx,
    task,
    steps.map(({ id, text }) => ({
      step: id,
      command,
      exit: ran.exit,
      at,
      ...on,
      log: logOf(id),
      asked: text,
    })),
  )
  for (const step of ids)
    await appendEvent(ctx, task, { event: "step_checked", step, exit: ran.exit })
  const which = ids.join(", ")
  const notes = [
    ...(moved
      ? [
          `The code changed while this ran, so it proves nothing about ${which} as the code is now. Run it again once the files stand still.`,
        ]
      : []),
    ...(ran.leftRunning ? [leftRunningWords(ran.leftRunning)] : []),
  ]
  return {
    step: which,
    command,
    exit: ran.exit,
    passed: ran.exit === 0,
    log: ids.map(logOf).join(", "),
    ...(ran.timedOut === true ? { timed_out: true as const } : {}),
    ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
  }
}

/**
 * `check step A<n> [A<n> …] [-- <program> <args…>]`: run the command once in the checkout and record
 * it for each step named. Without one, the first step's own command runs (`commandOf`).
 */
export async function runStep(
  ctx: Ctx,
  task: Task,
  ids: readonly string[],
  given: string | readonly string[] | null,
  runner: CommandRunner = shellRunner,
): Promise<Result<StepReply>> {
  const candidate = task.stage === "verify" ? await selectedReviewCandidate(ctx, task) : null
  if (candidate) task = { ...task, repoRoot: candidate.choice.checkout }
  const planned = (await proofOf(ctx, task)).steps
  const unknown = ids.find((id) => !planned.some((step) => step.id === id))
  const steps = planned.filter((step) => ids.includes(step.id))
  const [first] = steps
  if (first === undefined || unknown !== undefined)
    return err({
      code: "bad_args",
      message: `The Plan's Done means has no step ${unknown ?? ""}. Its steps are named A1, A2 … in the Plan.`,
    })
  const command = given !== null ? stepCommandLine(given) : await commandOf(ctx, task, first)
  if (command === "") return err({ code: "bad_args", message: noCommandWords(first) })
  return ok(
    await recordStep(ctx, task, steps, command, await attemptStep(ctx, task, command, runner)),
  )
}
