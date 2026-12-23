// The choices of an agent start, as New task and Start the build offer them: agent, model, effort,
// helper model, and the current branch, a new branch or a new worktree. One parser and one check for
// `task start --plan`, `build start` and `build schedule`.

import { readFile } from "node:fs/promises"
import { basename, resolve } from "node:path"
import {
  AGENT_NAMES,
  isNativeAgent,
  NATIVE_AGENTS,
  type NativeAgent,
  validModelId,
} from "../../core/agents/ids.ts"
import { canSetBuildWorkers } from "../../core/agents/model-values.ts"
import { attachmentProblem, type Incoming } from "../../core/interaction-docs/attachments.ts"
import { plannerEfforts } from "../../core/review/planners.ts"
import type { StartRequest } from "../../core/run/contracts.ts"
import { worktreeNameProblem, worktreePlan } from "../../core/run/worktree-plan.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"

/** How a build's start options read in a usage line. */
export const LAUNCH_USAGE =
  '[--model <id>] [--effort <level>] [--workers <model>] [--branch <name> | --worktree[=<name>]] [--asked "<the person\'s words>"]'

export type LaunchOptions = {
  agent?: string
  model?: string
  effort?: string
  workers?: string
  branch?: string
  /** A new worktree; its name, or true for the default one. */
  worktree?: string | true
  attach: string[]
}

const VALUED = ["agent", "model", "effort", "workers", "branch", "attach"] as const
type Valued = (typeof VALUED)[number]

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

/** Keeps one option of a start; what is wrong with it, or null. */
function keepOption(
  options: LaunchOptions,
  name: Valued | "worktree",
  value: string | undefined,
): string | null {
  if (name === "worktree") {
    if (options.worktree !== undefined) return "--worktree is given twice."
    options.worktree = value ?? true
    return value === "" ? "--worktree=<name> needs the name." : null
  }
  if (!value || value.startsWith("--")) return `--${name} needs its value.`
  if (name === "attach") options.attach.push(value)
  else if (options[name] !== undefined) return `--${name} is given twice.`
  else options[name] = value
  return null
}

/** Takes the options in `names` out of the words, wherever they stand; the rest stay as they are. */
export function takeLaunchOptions(
  words: readonly string[],
  names: readonly (Valued | "worktree")[],
): Result<{ options: LaunchOptions; rest: string[] }> {
  const options: LaunchOptions = { attach: [] }
  const rest: string[] = []
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? ""
    const [flag = "", ...given] = word.split("=")
    const name = names.find((entry) => flag === `--${entry}`)
    if (name === undefined) {
      rest.push(word)
      continue
    }
    const inline = given.length > 0 ? given.join("=").trim() : undefined
    const value = inline ?? (name === "worktree" ? undefined : words[++i]?.trim())
    const problem = keepOption(options, name, value)
    if (problem !== null) return bad(problem)
  }
  return ok({ options, rest })
}

/** The options that say how the planning agent starts; without `--plan` there is none to start. */
export function planningLaunch(words: string[], usage: string) {
  const taken = takeLaunchOptions(words, ["model", "effort", "branch", "worktree", "attach"])
  if (!taken.ok) return bad(`${taken.error.message} ${usage}`)
  const { rest } = taken.data
  return rest.length < words.length && !rest.includes("--plan")
    ? bad(
        `--model, --effort, --branch, --worktree and --attach say how the planning agent starts: add --plan. ${usage}`,
      )
    : taken
}

function effortProblem(agent: NativeAgent, effort: string): string | null {
  const levels = plannerEfforts(agent)
  if (levels.includes(effort)) return null
  return levels.length === 0
    ? `${AGENT_NAMES[agent]} sets its effort in the model: name no --effort for it.`
    : `${AGENT_NAMES[agent]} runs at ${levels.join(", ")} effort, not ${effort}.`
}

function workersProblem(agent: NativeAgent, workers: string): string | null {
  if (!canSetBuildWorkers(agent))
    return `${AGENT_NAMES[agent]} chooses its helpers' model itself: drop --workers.`
  return validModelId(agent, workers)
    ? null
    : `${AGENT_NAMES[agent]} has no model "${workers}" for its helpers.`
}

/** What is wrong with the model, effort and helper model for this agent, or null. */
export function launchProblem(agent: NativeAgent, options: LaunchOptions): string | null {
  const { model, effort, workers } = options
  if (model !== undefined && !validModelId(agent, model))
    return `${AGENT_NAMES[agent]} has no model "${model}".`
  const wrong = effort === undefined ? null : effortProblem(agent, effort)
  return wrong ?? (workers === undefined ? null : workersProblem(agent, workers))
}

export function launchAgent(named: string | undefined): Result<NativeAgent | undefined> {
  return named === undefined || isNativeAgent(named)
    ? ok(named)
    : bad(`--agent names one of ${NATIVE_AGENTS.join(", ")}.`)
}

type Place = Pick<StartRequest, "works" | "branch" | "worktreePath">

/** Where the work happens, with the folder and branch the App's page would show for it. */
export function launchPlace(
  options: Pick<LaunchOptions, "branch" | "worktree">,
  at: { checkout: string; name: string; prefix: string },
): Result<Place> {
  const { branch, worktree } = options
  if (branch !== undefined && worktree !== undefined)
    return bad("Choose --branch or --worktree: a worktree gets its own branch, named after it.")
  if (branch !== undefined) return ok({ works: "branch", branch })
  if (worktree === undefined) return ok({ works: "checkout" })
  const name = worktree === true ? at.name : worktree
  const problem = worktreeNameProblem(name)
  if (problem) return bad(problem)
  const plan = worktreePlan(at.checkout, name, at.prefix)
  return ok({ works: "worktree", branch: plan.branch, worktreePath: plan.folder })
}

/** The files of `--attach`, read and checked as the App checks a dropped file. */
export async function launchFiles(ctx: Ctx, paths: readonly string[]): Promise<Result<Incoming[]>> {
  const files: Incoming[] = []
  for (const path of paths) {
    try {
      const bytes = await readFile(resolve(ctx.env.cwd(), path))
      files.push({ name: basename(path), bytes: new Uint8Array(bytes) })
    } catch {
      return bad(`${path} could not be read.`)
    }
  }
  const problem = attachmentProblem(files)
  return problem ? bad(problem.replace("to a comment", "to a start")) : ok(files)
}

/** The body of a start: JSON, or a form when files go with it. */
export function startBody(
  request: StartRequest,
  files: readonly Incoming[],
): StartRequest | FormData {
  if (files.length === 0) return request
  const form = new FormData()
  form.append("request", JSON.stringify(request))
  for (const { name, bytes } of files) form.append("file", new File([bytes as BlobPart], name))
  return form
}
