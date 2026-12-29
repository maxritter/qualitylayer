// Running one reviewer process in a clean environment (and disposable checkout when needed).

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Reviewer } from "../agents/binary.ts"
import { AGENT_NAMES } from "../agents/ids.ts"
import { REVIEWS_DIR } from "../docs/names.ts"
import { nativeCommand } from "../platform.ts"
import type { Task } from "../task/store.ts"
import { type Checkout, disposableCheckout, needsCheckout } from "./checkout.ts"
import { REVIEW_EFFORT, reviewerEnv } from "./cross-command.ts"
import type { ReviewHandle } from "./cross-handles.ts"
import { type CrossReviewStep, retryStep } from "./cross-step.ts"
import { type Delivery, deliverBrief } from "./headless.ts"
import { guardOf } from "./headless-events.ts"
import { opencodeReviewEnvironment } from "./native-environment.ts"
import { type ProcessResult, runProcess } from "./reviewer-process.ts"
import { stopStrayWorkers } from "./stray-workers.ts"

const NAMES = AGENT_NAMES

export type CrossReviewResult = ReviewHandle & {
  /** The reviewer ran to the end and answered. */
  completed: boolean
  timedOut: boolean
  verdict: string | null
}

export type Outcome = {
  code: number
  stdout: string[]
  stderr: string
  timedOut: boolean
  /** What the reviewer did that broke the rule that a review changes no file, when the guard stopped it. */
  broke?: string[]
}

/** How an attempt to run the reviewer ended; `reason` is the plain-words cause when it did not answer. */
export type Attempt = {
  step: CrossReviewStep
  outcome: Outcome
  answer: string
  good: boolean
  reason: string
}

/** Who broke the rule that a review changes no file, and what the stream shows they did. */
export const ruleBreak = (name: string, found: readonly string[]): string =>
  `${name} broke the rule that a review changes no file: it ${found.join(", ")}`

/** The rule-break sentence of an outcome that has one, else null. */
export const brokeRule = (name: string, outcome: Outcome): string | null =>
  outcome.broke === undefined ? null : ruleBreak(name, outcome.broke)

/** Why a reviewer that did not answer did not, without exit codes. */
export function failureReason(name: string, outcome: Outcome): string {
  const { code, broke } = outcome
  if (broke !== undefined) return ruleBreak(name, broke)
  if (code === 126 || code === 127) return `${name} could not be started`
  if (code !== 0) return `${name} stopped with an error`
  return `${name} returned no answer`
}

/** A panel member's own answer of a round, kept beside the merged review: `reviews/plan-codex-1.md`. */
export const panelAnswerFile = (task: Pick<Task, "dir">, by: string, round: 1 | 2): string =>
  join(task.dir, REVIEWS_DIR, `plan-${by}-${round}.md`)

/** The outcome of a run; one the guard stopped is a failure that says which rule it broke. */
function outcomeOf(agent: Reviewer | undefined, done: ProcessResult): Outcome {
  const { broke, ...outcome } = done
  if (agent === undefined || broke === null) return outcome
  const said = `${ruleBreak(NAMES[agent], [broke])}. The review is discarded.`
  return {
    ...outcome,
    code: outcome.code === 0 ? 1 : outcome.code,
    broke: [broke],
    stderr: outcome.stderr === "" ? said : `${said}\n${outcome.stderr}`,
  }
}

/**
 * Run the reviewer to its end or its hard stop, keeping its progress for the Cockpit. `folders` are
 * the agents' folders Settings names (`agentFolders`): the environment's own variables win over them.
 */
export async function runReviewer(
  ...args: [
    task: Pick<Task, "repoRoot" | "runtimeDir" | "dir">,
    cmd: string[],
    brief: string,
    hardStop: number,
    seen: (line: string) => void,
    agent?: Reviewer,
    folders?: Record<string, string>,
    effort?: string,
  ]
): Promise<Outcome> {
  const [task, cmd, brief, hardStop, seen, agent, folders = {}, effort = REVIEW_EFFORT] = args
  let copy: Checkout | null = null
  let delivery: Delivery | null = null
  let native: ReturnType<typeof opencodeReviewEnvironment> | null = null
  try {
    const made = needsCheckout(agent) ? await disposableCheckout(task, agent, brief) : null
    if (typeof made === "string") return { code: 1, stdout: [], stderr: made, timedOut: false }
    copy = made
    const cwd = copy?.dir ?? task.repoRoot
    const baseEnv = { ...folders, ...reviewerEnv(agent), PWD: cwd }
    delivery = deliverBrief(agent, task.runtimeDir, copy?.remap(brief) ?? brief)
    if (agent === "opencode") {
      native = opencodeReviewEnvironment(baseEnv, task.runtimeDir, process.execPath)
      const modelFlag = cmd.indexOf("--model")
      if (modelFlag >= 0) {
        native.env.QUALITYLAYER_OPENCODE_MODEL = cmd[modelFlag + 1]
        native.env.QUALITYLAYER_OPENCODE_EFFORT = effort
      }
    }
    const [command, ...cmdArgs] = [...cmd, ...delivery.args]
    const [program, ...parameters] = nativeCommand(command as string, cmdArgs)
    const done = await runProcess({
      program: program as string,
      args: parameters,
      cwd,
      env: native?.env ?? (baseEnv as NodeJS.ProcessEnv),
      stdin: delivery.stdin,
      hardStop,
      seen,
      guard: agent === undefined ? null : guardOf(agent, cwd),
    })
    return outcomeOf(agent, done)
  } finally {
    if (agent === "cursor" && copy !== null) stopStrayWorkers(copy.dir)
    native?.close()
    delivery?.close()
    copy?.close()
  }
}

/**
 * The review to try once more after `tried` (D19), or null when none is.
 */
export async function secondStep(
  ctx: Ctx,
  task: Task,
  first: CrossReviewStep,
  tried: Attempt,
): Promise<CrossReviewStep | null> {
  if (tried.good || tried.outcome.timedOut) return null
  const again = await retryStep(ctx, task, first)
  return tried.outcome.broke !== undefined && again.by === first.by ? null : again
}
