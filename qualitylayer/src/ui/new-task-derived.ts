import type {
  Config,
  DefaultsAgent,
  PlanningDefaults,
  PlanningLaunch,
} from "../core/config-values.ts"
import { SHARED_PLAN_FILE } from "../core/interaction-docs/attachment-rules.ts"
import { reviewTarget } from "../core/review/review-only.ts"
import { defaultPermissionChoice } from "../core/run/launch-spec.ts"
import { branchPrefix, worktreeName } from "../core/run/worktree-plan.ts"
import type { SubagentModels } from "./api.ts"
import { KINDS, type NewTaskKind, type NewTaskStart } from "./new-task-copy.tsx"
import { startHint } from "./new-task-hint.ts"
import type { NewTaskProps } from "./new-task-model.ts"
import { appUnavailable, launchValues, PASTED_PLAN_FILE, PLAN_FILE } from "./new-task-state.ts"
import { isPlan, type SharedPage } from "./open-shared/shared-page.ts"
import type { ProjectTarget } from "./ProjectPicker.tsx"
import { launchAgentAvailable, preferredLaunchAgent } from "./run/AgentLaunchFields.tsx"
import { keptPlanners, type PlannerPick } from "./run/ExtraPlanners.tsx"
import { type LaunchBranchState, resolveLaunchBranch } from "./run/LaunchBranch.tsx"
import type { useOptionalRuns } from "./run-context.tsx"

function resolveOpeningAgent(
  asked: DefaultsAgent | null,
  remembered: PlanningLaunch | undefined,
  defaults: Config["planning"]["defaults"],
  installed: SubagentModels[] | null | undefined,
): DefaultsAgent {
  if (asked) return asked
  if (
    remembered &&
    launchAgentAvailable(remembered.agent, installed) &&
    remembered.agent !== "other"
  )
    return remembered.agent
  if (launchAgentAvailable(defaults.agent, installed)) return defaults.agent
  return preferredLaunchAgent(installed)
}

function isNewTaskStartBlocked(opts: {
  reason: string | null
  own: Exclude<DefaultsAgent, "other"> | null
  loading: boolean
  available: boolean
  starting: boolean
  resuming: string | null
  hasRuns: boolean
}): boolean {
  if (opts.reason !== null || opts.own === null || opts.loading) return true
  return !opts.available || opts.starting || opts.resuming !== null || !opts.hasRuns
}

/** Where an existing plan is: shared by somebody, pasted into the field, or an attached file. */
function planSource(prompt: string, files: File[], shared: boolean) {
  if (shared) return { pasted: false, planFile: null, fromPlan: SHARED_PLAN_FILE }
  if (prompt.trim() !== "") return { pasted: true, planFile: null, fromPlan: PASTED_PLAN_FILE }
  const planFile = files.find((file) => PLAN_FILE.test(file.name)) ?? null
  return { pasted: false, planFile, fromPlan: planFile?.name }
}

/** A shared page that is no plan is a request of its own: words beside it are optional. */
const pageSource = (kind: NewTaskKind) => ({
  ...{
    existing: false,
    plannable: kind === "feature" || kind === "bugfix",
    pasted: false,
    planFile: null,
  },
  ...{ fromPlan: undefined, empty: false, need: {} },
})

function newTaskSource(
  kind: NewTaskKind,
  startMode: NewTaskStart,
  { prompt, files, shared }: { prompt: string; files: File[]; shared: boolean },
) {
  const buildsNothing = kind === "chat" || kind === "review"
  const existing = !buildsNothing && startMode === "existing"
  const plannable = (kind === "feature" || kind === "bugfix") && !existing
  const { pasted, planFile, fromPlan } = existing
    ? planSource(prompt, files, shared)
    : { pasted: prompt.trim() !== "", planFile: null, fromPlan: undefined }
  // A review's field may stay empty (the current branch); other words wait for a pull request.
  const empty = existing
    ? fromPlan === undefined
    : kind === "review"
      ? reviewTarget(prompt) === null
      : prompt.trim() === ""
  const need = existing
    ? { need: "add a plan" }
    : kind === "review"
      ? { need: "paste a pull request link or number, or clear the field" }
      : {}
  return { existing, plannable, pasted, planFile, fromPlan, empty, need }
}

function openingValues(
  own: Exclude<DefaultsAgent, "other"> | null,
  defaults: Config["planning"]["defaults"],
  picks: Partial<Record<DefaultsAgent, Partial<PlanningDefaults>>>,
  remembered: PlanningLaunch | undefined,
) {
  return {
    ...launchValues(own, defaults, picks),
    ...(own && remembered?.agent === own ? { model: remembered.model, ...picks[own] } : {}),
  }
}

export function deriveNewTaskComputed(opts: {
  props: NewTaskProps
  kind: NewTaskKind
  startMode: NewTaskStart
  chosenWhere: "app" | "terminal"
  prompt: string
  /** What the new branch and worktree are named after: the request, or the ticket a link names. */
  named: string
  files: File[]
  /** A plan or another page somebody shared, filled in. */
  shared: SharedPage | null
  /** Why a page is not ready to go along, or null: it is read, or waits for what it is for. */
  hold: string | null
  asked: DefaultsAgent | null
  picks: Partial<Record<DefaultsAgent, Partial<PlanningDefaults>>>
  target: ProjectTarget | null
  choosingFolder: boolean
  branchState: LaunchBranchState
  planners: PlannerPick[]
  remembered: PlanningLaunch | undefined
  runs: ReturnType<typeof useOptionalRuns>
  starting: boolean
  resuming: string | null
  copying: boolean
  copied: { key: string; text: string } | null
}) {
  const { props, kind, startMode, prompt, files, target, branchState, planners, remembered, runs } =
    opts
  const defaults = props.config.planning.defaults
  const agent = resolveOpeningAgent(opts.asked, remembered, defaults, props.installed)
  const available = launchAgentAvailable(agent, props.installed)
  const own = agent === "other" ? null : agent
  const { shared } = opts
  const { existing, plannable, pasted, planFile, fromPlan, empty, need } =
    shared && !isPlan(shared.preview)
      ? pageSource(kind)
      : newTaskSource(kind, startMode, { prompt, files, shared: shared !== null })
  const appOff = appUnavailable(props.runSupport, runs !== null, props.installed)
  const inApp = appOff === null && opts.chosenWhere === "app"
  const where: "app" | "terminal" = inApp ? "app" : "terminal"
  const chosenPlanners = plannable ? keptPlanners(inApp ? agent : "other", planners) : []
  const values = openingValues(own, defaults, opts.picks, remembered)
  const permission = defaultPermissionChoice(props.config, agent, remembered)
  const resolved = resolveLaunchBranch(branchState, {
    defaultBranch: `${branchPrefix(kind)}${worktreeName(opts.named)}`,
    defaultName: worktreeName(opts.named),
    prefix: branchPrefix(kind),
    checkout: target?.path ?? null,
  })
  const reason = startHint({
    noun: KINDS[kind].noun,
    ...need,
    empty,
    hold: opts.hold,
    inApp,
    hasProject: target !== null && target.available !== false,
    branchProblem: resolved.problem,
    choosingFolder: opts.choosingFolder,
    canStart: props.runSupport?.canStart === true,
  })
  const startBlocked = isNewTaskStartBlocked({
    reason,
    own,
    loading: props.installed == null,
    available,
    starting: opts.starting,
    resuming: opts.resuming,
    hasRuns: runs !== null,
  })
  const copyBlocked = empty || opts.hold !== null || opts.copying
  const previewKey = JSON.stringify([
    kind,
    startMode,
    prompt,
    chosenPlanners,
    files.map((file) => [file.name, file.size, file.lastModified]),
    opts.shared?.preview.ticket,
  ])
  return {
    agent,
    own,
    existing,
    plannable,
    pasted,
    planFile,
    fromPlan,
    empty,
    appOff,
    inApp,
    where,
    chosenPlanners,
    values,
    permission,
    resolved,
    reason,
    startBlocked,
    copyBlocked,
    previewKey,
    done: opts.copied?.key === previewKey,
  }
}
