import {
  AGENT_OWN,
  canSetBuildWorkers,
  modelName,
  offeredModels,
  orchestratorModel,
  smallChangeModel,
  startsOnOwnModel,
} from "../core/agents/model-values.ts"
import type { DEFAULT_CONFIG } from "../core/config-values.ts"
import {
  acceptsModel,
  buildAgentOf,
  type StartAgent,
  type StartChoice,
  type StartEffort,
  sessionModels,
  startDefaults,
} from "../core/handoff/start-values.ts"
import { agentInvocation } from "../core/run/launch-spec.ts"
import type { PickOption } from "./ModelPick.tsx"
import type { retainedPlanningStart } from "./planning-start.ts"
import { launchAgentAvailable, preferredLaunchAgent } from "./run/AgentLaunchFields.tsx"
import type {
  LaunchBranchResolved,
  LaunchBranchState,
  resolveLaunchBranch,
} from "./run/LaunchBranch.tsx"
import { launchModelOptions } from "./settings/Defaults.tsx"
import type { StartServices } from "./start-context.ts"

export type BuildLaunchSelection = {
  answers?: "app" | "terminal"
  agent: StartAgent
  model: string
  effort: StartEffort
  runWhere: "app" | "terminal"
  works: "checkout" | "branch" | "worktree"
  branch?: string
  worktreePath?: string
  continuation: "same" | "new"
}

export type AgentPicks = Partial<Record<StartAgent, Partial<StartChoice>>>

export type BuildDraft = {
  agent: StartAgent | null
  where: "app" | "terminal" | null
  files: File[]
  picks: AgentPicks
  branch: LaunchBranchState | null
}

export const settingsDrafts = new Map<string, BuildDraft>()

function isBuildDraftEmpty(draft: BuildDraft): boolean {
  if (draft.where !== null || draft.files.length > 0) return false
  return draft.agent === null && draft.branch === null && Object.keys(draft.picks).length === 0
}

export function keepBuildDraft(task: string, draft: BuildDraft) {
  settingsDrafts.delete(task)
  if (isBuildDraftEmpty(draft)) return
  settingsDrafts.set(task, draft)
  while (settingsDrafts.size > 32) {
    const oldest = settingsDrafts.keys().next().value
    if (oldest !== undefined) settingsDrafts.delete(oldest)
  }
}

export function startReason(facts: {
  opened: boolean
  canStart: boolean
  discovering: boolean
  available: boolean
  reading: boolean
  resolved: LaunchBranchResolved
}): string | null {
  if (!facts.opened) return "Open the task to start its build."
  if (!facts.canStart)
    return "This browser can watch and stop. Start from the App or a browser it opened."
  if (facts.discovering || !facts.available)
    return facts.discovering ? "Checking installed agents…" : "Choose an installed agent."
  if (facts.reading || facts.resolved.problem !== null)
    return facts.reading ? "Reading the build branch…" : facts.resolved.problem
  return facts.resolved.works === "worktree" && facts.resolved.plan === null
    ? "The project checkout is unavailable."
    : null
}

export function updateBuildPicks(
  current: AgentPicks,
  active: StartAgent,
  patch: Partial<StartChoice>,
): AgentPicks {
  const selected = patch.agent ?? active
  return {
    ...current,
    [selected]: {
      ...current[selected],
      ...(!patch.agent && patch.model !== undefined ? { model: patch.model } : {}),
      ...(!patch.agent && patch.effort !== undefined ? { effort: patch.effort } : {}),
      ...(!patch.agent && patch.workers !== undefined ? { workers: patch.workers } : {}),
      where: "new",
    },
  }
}

/** The person's pick on the card, else the shared build-agent order among installed agents. */
export function resolveBuildAgent(
  askedAgent: StartAgent | null,
  saved: Pick<typeof DEFAULT_CONFIG, "implement">,
  plannedAgent: StartAgent | undefined,
  installed: StartServices["installed"],
): StartAgent {
  if (askedAgent) return askedAgent
  return (
    buildAgentOf(plannedAgent, saved, (agent) => launchAgentAvailable(agent, installed)) ??
    preferredLaunchAgent(installed)
  )
}

export function computeBuildChoice(opts: {
  saved: typeof DEFAULT_CONFIG
  agent: StartAgent
  small: boolean
  picked: Partial<StartChoice>
  inherited: ReturnType<typeof retainedPlanningStart>
  answers: "app" | "terminal"
}) {
  const { saved, agent, small, picked, inherited, answers } = opts
  const buildWorkers = canSetBuildWorkers(agent)
  const defaults = startDefaults(saved, agent, small)
  const mine = {
    ...defaults,
    ...(!buildWorkers && inherited && defaults.model === AGENT_OWN
      ? { model: inherited.model }
      : {}),
  }
  const workers = buildWorkers ? (picked.workers ?? mine.workers) : AGENT_OWN
  const listedModels =
    agent === "other"
      ? sessionModels(agent)
      : offeredModels(agent, sessionModels(agent), [mine.model, picked.model, inherited?.model])
  const models =
    inherited?.model &&
    agent !== "other" &&
    !listedModels.some((model) => model.id === inherited.model)
      ? [...listedModels, { id: inherited.model, name: modelName(agent, inherited.model) }]
      : listedModels
  const choice: StartChoice = {
    ...mine,
    ...picked,
    answers,
    where: "new",
    workers,
    model:
      picked.model !== undefined && acceptsModel(agent, models, picked.model)
        ? picked.model
        : mine.model,
  }
  const sessionOptions: PickOption[] =
    agent === "other"
      ? []
      : launchModelOptions(
          agent,
          models,
          startsOnOwnModel(agent)
            ? AGENT_OWN
            : small
              ? smallChangeModel(agent)
              : orchestratorModel(agent),
        )
  return { mine, workers, choice, sessionOptions }
}

export function buildSelectionFor(opts: {
  inApp: boolean
  answers: "app" | "terminal"
  agent: StartAgent
  choice: StartChoice
  resolved: ReturnType<typeof resolveLaunchBranch>
}): BuildLaunchSelection {
  if (!opts.inApp) {
    return {
      answers: opts.answers,
      agent: "other",
      model: "",
      effort: "high",
      runWhere: "terminal",
      works: "checkout",
      continuation: "new",
    }
  }
  return {
    answers: opts.answers,
    agent: opts.agent,
    model: opts.choice.model,
    effort: opts.choice.effort,
    runWhere: "app",
    works: opts.resolved.works,
    ...(opts.resolved.works !== "checkout" ? { branch: opts.resolved.branch } : {}),
    ...(opts.resolved.plan ? { worktreePath: opts.resolved.plan.folder } : {}),
    continuation: "new",
  }
}

export function formatBuildPrompt(task: string, attached: readonly string[]): string {
  return `${agentInvocation("other", "terminal")} implement the approved task ${task}.${
    attached.length ? `\n\nAttached files:\n${attached.map((path) => `- ${path}`).join("\n")}` : ""
  }`
}

export function buildActionLabel(
  confirmLabel: string | ((selection: BuildLaunchSelection) => string) | undefined,
  hasConfirm: boolean,
  inApp: boolean,
  selection: BuildLaunchSelection,
): string {
  const custom = typeof confirmLabel === "function" ? confirmLabel(selection) : confirmLabel
  if (custom !== undefined) return custom
  if (hasConfirm) return inApp ? "Approve & start" : "Approve"
  return inApp ? "Start the build" : "Copy request"
}
