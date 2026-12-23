// Argument parsing and validation for `qualitylayer task start`.

import { isNativeAgent, NATIVE_AGENTS } from "../../core/agents/ids.ts"
import { ARTIFACT_NAME } from "../../core/artifact/format.ts"
import { GATE_MODES, type GateMode } from "../../core/flow.ts"
import { type ExtraPlanner, PLANNERS_USAGE, parsePlanners } from "../../core/review/planners.ts"
import type { OriginalSource } from "../../core/task/adoption.ts"
import type { TaskType } from "../../core/task/store.ts"
import { err, ok, type Result } from "../../ctx.ts"
import type { LaunchOptions } from "./launch-options.ts"
import { parseArgs } from "./shared.ts"
import { splitWords } from "./task-start-words.ts"

/** The parser's own flag list; `qualitylayer --help` and `task start --help` print it as is. */
export const START_USAGE =
  'usage: qualitylayer task start "<request>" [--type feature|bug|chat] [--title <words>] [--terminal | --app] [--factory <ref>] [--param <key>=<value>]... [--gates two-gates|verify-only|autonomous] [--from <ticket link>] [--plan [--agent <id>] [--model <id>] [--effort <level>] [--branch <name> | --worktree[=<name>]] [--attach <file>]...] [--planners <agent:model[:effort]>[,<agent:model[:effort]>]] · task start --from-plan <artifact|file.html|file.md|file.txt|-> [--title <words>] · task start --type review ["<pull request link>"] [--title <words>]'

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

export type ParsedTaskStart = {
  said: string
  from: string | undefined
  chosenType: TaskType
  explicitType: boolean
  title: string | undefined
  answers: "terminal" | "app" | undefined
  factoryId?: string
  /** `--param <key>=<value>`, repeatable: this task's own factory parameters. */
  params: string[]
  gateMode: GateMode | undefined
  planners: ExtraPlanner[]
  plan: boolean
  agent: string | undefined
  /** How `--plan` starts the agent: model, effort, a new branch or worktree, and files. */
  launch: LaunchOptions
  source: OriginalSource | undefined
}

const TASK_TYPES = new Map<string, TaskType>([
  ["feature", "feature"],
  ["bug", "bugfix"],
  ["bugfix", "bugfix"],
  ["chat", "chat"],
  ["review", "review"],
])

/** How a refusal names each task type that takes no extra planners. */
const TYPE_WORDS: Record<TaskType, string> = {
  feature: "feature",
  bugfix: "bug fix",
  review: "review",
  chat: "Chat",
}

function parseTaskType(flag: string | true | undefined): TaskType | null {
  if (flag === undefined) return "feature"
  return (typeof flag === "string" && TASK_TYPES.get(flag)) || null
}

function validateSources(
  said: string,
  from: string | true | undefined,
  fromPlan: string | true | undefined,
): Result<null> {
  if (from === true || (from !== undefined && fromPlan !== undefined))
    return bad(
      `--from takes one ticket link, and a task starts from a link or from a plan, not both. ${START_USAGE}`,
    )
  const missingAll = fromPlan === undefined && said === "" && from === undefined
  const planWithWords = fromPlan !== undefined && said !== ""
  if (fromPlan === true || missingAll || planWithWords) {
    return bad(
      fromPlan === undefined
        ? START_USAGE
        : `--from-plan takes the plan only: put your words in the plan, or name the task with --title. ${START_USAGE}`,
    )
  }
  return ok(null)
}

function parseExtraPlanners(
  flag: string | true | undefined,
  chosenType: TaskType,
): Result<ExtraPlanner[]> {
  if (flag === undefined) return ok([])
  const read = typeof flag === "string" ? parsePlanners(flag) : PLANNERS_USAGE
  if (typeof read === "string") return bad(`${read}. ${START_USAGE}`)
  if (chosenType !== "feature")
    return bad(
      `Extra planners are for feature tasks, not a ${TYPE_WORDS[chosenType]}: drop --planners or --type. ${START_USAGE}`,
    )
  return ok(read)
}

function validateBasicFlags(
  flags: Record<string, string | true>,
  chosenType: TaskType,
): Result<{ answers: "terminal" | "app" | undefined; agent: string | undefined }> {
  if (chosenType === "chat" && flags["from-plan"] !== undefined)
    return bad(
      `A Chat starts from the person's words, not from a plan: drop --from-plan or --type chat. ${START_USAGE}`,
    )
  if (flags.title === true || (typeof flags.title === "string" && flags.title.trim() === ""))
    return bad(`--title takes the words. ${START_USAGE}`)
  if (
    (flags.terminal === true && flags.app === true) ||
    Object.keys(flags).some((name) => /^(terminal|app)=/.test(name))
  )
    return bad(`choose --terminal or --app. ${START_USAGE}`)
  const plan = flags.plan === true
  const agent = typeof flags.agent === "string" ? flags.agent : undefined
  if (flags.agent !== undefined && (!plan || !isNativeAgent(agent)))
    return bad(
      `--agent <id> names one of ${NATIVE_AGENTS.join(", ")} and goes with --plan. ${START_USAGE}`,
    )
  const answers = flags.terminal === true ? "terminal" : flags.app === true ? "app" : undefined
  return ok({ answers, agent })
}

async function readOriginalSource(
  fromPlan: string | true | undefined,
  readStdin: () => Promise<Uint8Array>,
): Promise<Result<OriginalSource | undefined>> {
  if (typeof fromPlan !== "string") return ok(undefined)
  try {
    return ok(
      fromPlan === "-"
        ? { kind: "pasted", bytes: await readStdin() }
        : ARTIFACT_NAME.test(fromPlan)
          ? { kind: "artifact", name: fromPlan }
          : { kind: "file", path: fromPlan },
    )
  } catch (cause) {
    return bad(
      cause instanceof Error ? cause.message : "The original plan could not be read from stdin.",
    )
  }
}

/** A review takes a pull request link, or nothing for the current branch; other tasks check their sources. */
function validateTypeSources(
  said: string,
  flags: Record<string, string | true>,
  chosenType: TaskType,
): Result<null> {
  if (chosenType !== "review") return validateSources(said, flags.from, flags["from-plan"])
  const extra = ["from", "from-plan", "planners", "plan", "agent"].find(
    (name) => flags[name] !== undefined,
  )
  return extra === undefined
    ? ok(null)
    : bad(`A review takes a pull request link or nothing: drop --${extra}. ${START_USAGE}`)
}

function validateTaskStartFlags(
  said: string,
  flags: Record<string, string | true>,
): Result<{
  chosenType: TaskType
  answers: "terminal" | "app" | undefined
  agent: string | undefined
  planners: ExtraPlanner[]
}> {
  const chosenType = parseTaskType(flags.type)
  if (chosenType === null) return bad(`--type is feature, bug, chat or review. ${START_USAGE}`)
  const checkedSources = validateTypeSources(said, flags, chosenType)
  if (!checkedSources.ok) return checkedSources
  const basic = validateBasicFlags(flags, chosenType)
  if (!basic.ok) return basic
  // Up to two extra planners for a feature task, each an agent on a chosen model and effort (Max, 11 November 2026).
  const planners = parseExtraPlanners(flags.planners, chosenType)
  if (!planners.ok) return planners
  return ok({ chosenType, ...basic.data, planners: planners.data })
}

const isFactoryTaskType = (type: string | true | undefined) => type !== "chat" && type !== "review"

function parseFactoryAndGates(
  flags: Record<string, string | true>,
): Result<{ factoryId: string | undefined; gateMode: GateMode | undefined }> {
  const factoryId = flags.factory
  const validFactory =
    typeof factoryId === "string" && !!factoryId.trim() && isFactoryTaskType(flags.type)
  if (factoryId !== undefined && !validFactory)
    return bad(
      flags.type === "review"
        ? 'A factory brings its own review: leave out --type, as in task start "<pull request link>" --factory ql/pr-review-triage.'
        : "--factory needs a task factory ref and a feature or bug task.",
    )
  const rawGates = flags.gates
  if (
    rawGates !== undefined &&
    (typeof rawGates !== "string" || !GATE_MODES.includes(rawGates as GateMode))
  ) {
    return bad(`--gates must be one of ${GATE_MODES.join(", ")}. ${START_USAGE}`)
  }
  const gateMode = typeof rawGates === "string" ? (rawGates as GateMode) : undefined
  return ok({ factoryId: typeof factoryId === "string" ? factoryId : undefined, gateMode })
}

export async function parseTaskStartArgs(
  words: string[],
  readStdin: () => Promise<Uint8Array>,
): Promise<Result<ParsedTaskStart>> {
  const split = splitWords(words, START_USAGE)
  if (!split.ok) return split
  const { launch, params, rest } = split.data
  const { positional, flags } = parseArgs(rest, [
    "type",
    "title",
    "agent",
    "from-plan",
    "from",
    "planners",
    "gates",
    "factory",
  ])
  const chosen = parseFactoryAndGates(flags)
  if (!chosen.ok) return chosen
  const { factoryId, gateMode } = chosen.data
  const said = positional.join(" ").trim()
  const checked = validateTaskStartFlags(said, flags)
  if (!checked.ok) return checked
  const source = await readOriginalSource(flags["from-plan"], readStdin)
  if (!source.ok) return source
  return ok({
    said,
    from: typeof flags.from === "string" ? flags.from : undefined,
    chosenType: checked.data.chosenType,
    explicitType: flags.type !== undefined,
    title: typeof flags.title === "string" ? flags.title : undefined,
    answers: checked.data.answers,
    gateMode,
    ...(factoryId ? { factoryId: factoryId.trim() } : {}),
    params,
    planners: checked.data.planners,
    plan: flags.plan === true,
    agent: checked.data.agent,
    launch,
    source: source.data,
  })
}
