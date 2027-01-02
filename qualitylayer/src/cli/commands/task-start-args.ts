// Argument parsing and validation for `qualitylayer task start`.

import { isNativeAgent, NATIVE_AGENTS } from "../../core/agents/ids.ts"
import { type GateMode, TASK_GATES } from "../../core/flow.ts"
import type { Go } from "../../core/next/from-page.ts"
import { type ExtraPlanner, PLANNERS_USAGE, parsePlanners } from "../../core/review/planners.ts"
import type { OriginalSource } from "../../core/task/adoption.ts"
import type { TaskType } from "../../core/task/store.ts"
import { ok, type Result } from "../../ctx.ts"
import type { LaunchOptions } from "./launch-options.ts"
import { parseArgs, splitAsked, unknownOption } from "./shared.ts"
import { cardFlag } from "./task-start-card.ts"
import {
  type DesignFlag,
  designFlag,
  readOriginalSource,
  type StartDesign,
  validateTypeSources,
} from "./task-start-sources.ts"
import { bad, START_USAGE } from "./task-start-usage.ts"
import { splitWords, whyFlag } from "./task-start-words.ts"

export { START_USAGE }

export type ParsedTaskStart = {
  said: string
  from: string | undefined
  /** `--card`: the idea of the Board this task is for. */
  card?: string | undefined
  chosenType: TaskType
  explicitType: boolean
  title: string | undefined
  answers: "terminal" | "app" | undefined
  factoryId?: string
  /** `--why`: why the agent took this factory; it stands on the task. */
  why?: string
  /** `--param <key>=<value>`, repeatable: this task's own factory parameters. */
  params: string[]
  gateMode: GateMode | undefined
  /** `--gates none`: the finished change does not wait for the person either. */
  finalLetGo: boolean
  /** The person's words for an approval or a review this start gives up, or to build the page it starts from. */
  asked: string | undefined
  /** Those words as they typed them, where they approve that page. */
  go?: Go | undefined
  /** The command's other words, to be shown again. */
  typed: readonly string[]
  planners: ExtraPlanner[]
  plan: boolean
  agent: string | undefined
  /** How `--plan` starts the agent: model, effort, a new branch or worktree, and files. */
  launch: LaunchOptions
  source: OriginalSource | undefined
  /** `--design`, and the page it names once it is read. */
  design: DesignFlag | undefined
  shared?: StartDesign
}

const TASK_TYPES = new Map<string, TaskType>([
  ["feature", "feature"],
  ["bug", "bugfix"],
  ["bugfix", "bugfix"],
  ["chat", "chat"],
  ["review", "review"],
])

function parseTaskType(flag: string | true | undefined): TaskType | null {
  if (flag === undefined) return "feature"
  return (typeof flag === "string" && TASK_TYPES.get(flag)) || null
}

function parseExtraPlanners(
  flag: string | true | undefined,
  chosenType: TaskType,
): Result<ExtraPlanner[]> {
  if (flag === undefined) return ok([])
  const read = typeof flag === "string" ? parsePlanners(flag) : PLANNERS_USAGE
  if (typeof read === "string") return bad(`${read}. ${START_USAGE}`)
  if (chosenType === "chat" || chosenType === "review")
    return bad(
      `Extra planners read a plan, and a ${chosenType === "chat" ? "Chat" : "review"} has none: drop --planners or --type. ${START_USAGE}`,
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

/** What the Plan gets besides its words: who else plans, and the page somebody shared. */
function parsePlanInput(
  flags: Record<string, string | true>,
  chosenType: TaskType,
): Result<Pick<ParsedTaskStart, "planners" | "design">> {
  // Up to two extra planners for a task, each an agent on a chosen model and effort (Max, 11 November 2026).
  const planners = parseExtraPlanners(flags.planners, chosenType)
  if (!planners.ok) return planners
  const design = designFlag(flags)
  return design.ok ? ok({ planners: planners.data, design: design.data }) : design
}

function validateTaskStartFlags(
  said: string,
  flags: Record<string, string | true>,
): Result<{
  chosenType: TaskType
  answers: "terminal" | "app" | undefined
  agent: string | undefined
  planners: ExtraPlanner[]
  design: ParsedTaskStart["design"]
  card: string | undefined
}> {
  const chosenType = parseTaskType(flags.type)
  if (chosenType === null) return bad(`--type is feature, bug, chat or review. ${START_USAGE}`)
  const checkedSources = validateTypeSources(said, flags, chosenType)
  if (!checkedSources.ok) return checkedSources
  const basic = validateBasicFlags(flags, chosenType)
  if (!basic.ok) return basic
  const planned = parsePlanInput(flags, chosenType)
  if (!planned.ok) return planned
  const card = cardFlag(flags)
  return card.ok ? ok({ chosenType, card: card.data, ...basic.data, ...planned.data }) : card
}

const isFactoryTaskType = (type: string | true | undefined) => type !== "chat" && type !== "review"

function parseFactoryAndGates(flags: Record<string, string | true>): Result<{
  why: string | undefined
  factoryId: string | undefined
  gateMode: GateMode | undefined
  finalLetGo: boolean
}> {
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
  if (rawGates !== undefined && !TASK_GATES.includes(String(rawGates)))
    return bad(`--gates must be one of ${TASK_GATES.join(", ")}. ${START_USAGE}`)
  const finalLetGo = rawGates === "none"
  const why = whyFlag(flags)
  if (!why.ok) return why
  return ok({
    why: why.data,
    factoryId: typeof factoryId === "string" ? factoryId : undefined,
    gateMode: finalLetGo ? "autonomous" : (rawGates as GateMode | undefined),
    finalLetGo,
  })
}

const VALUES = [
  ...["type", "title", "agent", "from-plan", "from", "design", "planners", "gates", "factory"],
  ...["why", "card"],
]
const SWITCHES = ["plan", "terminal", "app", "password-stdin"]
/** Read by `splitAsked` and `splitWords`; here they can only be what a mistyped one meant. */
const TAKEN_BEFORE = ["asked", "param", "model", "effort", "branch", "worktree", "attach"]

/** The words by what they are; a mistyped option is refused here, else its value would be read as the request. */
function readWords(typed: string[]) {
  const split = splitWords(typed, START_USAGE)
  if (!split.ok) return split
  const { launch, params, rest } = split.data
  const read = parseArgs(rest, VALUES)
  const unknown = unknownOption(read.flags, [...VALUES, ...SWITCHES, ...TAKEN_BEFORE])
  return unknown === null
    ? ok({ launch, params, ...read })
    : bad(`${unknown} Nothing was started. ${START_USAGE}`)
}

export async function parseTaskStartArgs(
  words: string[],
  readStdin: () => Promise<Uint8Array>,
): Promise<Result<ParsedTaskStart>> {
  const { asked, rest: typed } = splitAsked(words)
  const read = readWords(typed)
  if (!read.ok) return read
  const { launch, params, positional, flags } = read.data
  const chosen = parseFactoryAndGates(flags)
  if (!chosen.ok) return chosen
  const { factoryId, why, gateMode, finalLetGo } = chosen.data
  const said = positional.join(" ").trim()
  const checked = validateTaskStartFlags(said, flags)
  if (!checked.ok) return checked
  const source = await readOriginalSource(flags["from-plan"], readStdin)
  if (!source.ok) return source
  return ok({
    said,
    from: typeof flags.from === "string" ? flags.from : undefined,
    card: checked.data.card,
    chosenType: checked.data.chosenType,
    explicitType: flags.type !== undefined,
    title: typeof flags.title === "string" ? flags.title : undefined,
    answers: checked.data.answers,
    gateMode,
    finalLetGo,
    asked,
    typed,
    ...(factoryId ? { factoryId: factoryId.trim() } : {}),
    ...(why ? { why } : {}),
    params,
    planners: checked.data.planners,
    plan: flags.plan === true,
    agent: checked.data.agent,
    launch,
    source: source.data,
    design: checked.data.design,
  })
}
