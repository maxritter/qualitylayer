import { useContext, useEffect, useId, useRef, useState } from "react"
import { isNativeAgent } from "../core/agents/ids.ts"
import { usableLastStart } from "../core/config-rules.ts"
import { DEFAULT_CONFIG } from "../core/config-values.ts"
import type { StartAgent } from "../core/handoff/start-values.ts"
import { defaultPermissionChoice } from "../core/run/launch-spec.ts"
import { BUILD_BRANCH_PREFIX, buildName } from "../core/run/worktree-plan.ts"
import type { Flow } from "../core/scaling.ts"
import type { BuildWhenMode } from "./BuildScheduleControl.tsx"
import type { ClipboardCopy } from "./clipboard.ts"
import { runBuildCopy, runBuildSchedule, runBuildStart } from "./implement-start-actions.ts"
import {
  type AgentPicks,
  type BuildDraft,
  type BuildLaunchSelection,
  buildActionLabel,
  buildSelectionFor,
  computeBuildChoice,
  formatBuildPrompt,
  keepBuildDraft,
  resolveBuildAgent,
  settingsDrafts,
  startReason,
} from "./implement-start-derived.ts"
import type { BuildArtifacts } from "./implement-start-parts.tsx"
import { retainedPlanningStart } from "./planning-start.ts"
import { availableLaunchAgents, launchAgentAvailable } from "./run/AgentLaunchFields.tsx"
import {
  INITIAL_BRANCH_STATE,
  type LaunchBranchState,
  resolveLaunchBranch,
} from "./run/LaunchBranch.tsx"
import { NO_AGENT, NO_RUNS } from "./run/launch-copy.ts"
import { useOptionalRuns } from "./run-context.tsx"
import { buildRunForTask, uploadHandoffAttachments } from "./runs-api.ts"
import { formatScheduleWhen, toLocalTimeInput } from "./schedules-api.ts"
import { useCreditsNote } from "./sidebar/use-credits-note.ts"
import { useStartBranch } from "./start-branch.ts"
import { StartContext, type StartServices, setStartAgent } from "./start-context.ts"

export type ImplementStartProps = {
  task: string
  planned: string
  flow: Flow | null
  onCopy: ClipboardCopy
  compact?: boolean
  onStarted?: () => void
  onOpened?: () => void
  onConfirmStart?: (launch: () => Promise<void>, selection: BuildLaunchSelection) => Promise<void>
  confirmLabel?: string | ((selection: BuildLaunchSelection) => string)
  onCancel?: () => void
  cancelDisabled?: boolean
  saveAttachments?: (files: File[]) => Promise<string[]>
  artifacts?: BuildArtifacts
  planApproved?: boolean
  initialWhen?: BuildWhenMode
}

function useBuildDraftState(draftTaskId: string | undefined) {
  const settingsDraft = useRef(settingsDrafts.get(draftTaskId ?? "")).current
  const [askedAgent, setAgent] = useState<StartAgent | null>(settingsDraft?.agent ?? null)
  const [chosenWhere, setChosenWhere] = useState<"app" | "terminal" | null>(
    settingsDraft?.where ?? null,
  )
  const [files, setFiles] = useState<File[]>(settingsDraft?.files ?? [])
  const [fileRevision, setFileRevision] = useState(0)
  const [agentPicks, setAgentPicks] = useState<AgentPicks>(settingsDraft?.picks ?? {})
  const [pickedBranch, setPickedBranch] = useState<LaunchBranchState | null>(
    settingsDraft?.branch ?? null,
  )
  const completed = useRef(false)
  const retained = useRef<BuildDraft | null>(null)
  retained.current = {
    agent: askedAgent,
    where: chosenWhere,
    files,
    picks: agentPicks,
    branch: pickedBranch,
  }
  useEffect(
    () => () => {
      if (!draftTaskId || completed.current || !retained.current) return
      keepBuildDraft(draftTaskId, retained.current)
    },
    [draftTaskId],
  )
  return {
    askedAgent,
    setAgent,
    chosenWhere,
    setChosenWhere,
    files,
    setFiles,
    fileRevision,
    setFileRevision,
    agentPicks,
    setAgentPicks,
    pickedBranch,
    setPickedBranch,
    completed,
  }
}

function cachedAttachmentPaths(
  files: File[],
  again: { files: File[]; paths: string[] } | null,
): string[] | null {
  if (files.length === 0) return []
  if (again && again.files.length === files.length && again.files.every((f, i) => f === files[i]))
    return again.paths
  return null
}

function useBuildAttachmentCache(
  files: File[],
  saveAttachments: (files: File[]) => Promise<string[]>,
) {
  const uploaded = useRef<{ files: File[]; paths: string[] } | null>(null)
  const readyPaths = () => cachedAttachmentPaths(files, uploaded.current)
  const savedPaths = async (): Promise<string[]> => {
    const ready = readyPaths()
    if (ready !== null) return ready
    const paths = await saveAttachments(files)
    uploaded.current = { files: [...files], paths }
    return paths
  }
  return { readyPaths, savedPaths }
}

function resolveAppOffReason(
  supported: boolean,
  reason: string | undefined,
  discovering: boolean,
  installed: StartServices["installed"],
): string | null {
  if (!supported) return reason?.trim() || NO_RUNS
  return !discovering && availableLaunchAgents(installed).length === 0 ? NO_AGENT : null
}

function useBuildStartSetup(task: string, planned: string, flow: Flow | null) {
  const services = useContext(StartContext)
  const detail = services?.task?.slug === task ? services.task : null
  const saved = services?.config ?? DEFAULT_CONFIG
  const runs = useOptionalRuns()
  // The task's planning start, its model checked as New task checks a remembered one.
  const planning = usableLastStart(
    detail?.planningStart ?? retainedPlanningStart(detail?.id, runs?.runs ?? []),
    saved.planning.defaults,
    saved.addedModels,
  )
  const supported = services?.runSupport?.supported === true && runs !== null
  const canStart = services?.runSupport?.canStart === true
  const canConfigure = services?.runSupport?.canConfigure === true
  const installed = services?.installed
  const discovering = installed == null
  const draft = useBuildDraftState(detail?.id)
  const plannedAgent = planning?.agent ?? (isNativeAgent(planned) ? planned : undefined)
  const lastBuilt = saved.implement.lastAgent
  const agent = resolveBuildAgent(draft.askedAgent, saved, plannedAgent, installed)
  const available = launchAgentAvailable(agent, installed)
  const own = agent !== "other"
  const credits = useCreditsNote(own ? agent : undefined)
  const checkout = detail?.checkout?.trim() || detail?.session?.checkout?.trim() || null
  const appOff = resolveAppOffReason(
    supported,
    services?.runSupport?.reason,
    discovering,
    installed,
  )
  const inApp = appOff === null && (draft.chosenWhere ?? planning?.runWhere ?? "app") === "app"
  const where: "app" | "terminal" = inApp ? "app" : "terminal"
  const branchState: LaunchBranchState = draft.pickedBranch ?? INITIAL_BRANCH_STATE
  const resolved = resolveLaunchBranch(branchState, {
    defaultBranch: `${BUILD_BRANCH_PREFIX}${detail?.slug.replace(/^\d{4}-\d{2}-\d{2}-/, "") ?? ""}`,
    defaultName: buildName(detail?.slug ?? ""),
    prefix: BUILD_BRANCH_PREFIX,
    checkout,
  })
  const small = flow?.light === true
  const inherited = planning?.agent === agent ? planning : undefined
  const permission = defaultPermissionChoice(saved, agent, inherited)
  const builtChoice = computeBuildChoice({
    saved,
    agent,
    small,
    picked: draft.agentPicks[agent] ?? {},
    inherited: inherited ?? null,
    answers: where,
  })
  useEffect(() => {
    setStartAgent(inApp ? agent : "other", false, inApp)
    return () => setStartAgent(null)
  }, [agent, inApp])
  const branch = useStartBranch(detail?.id ?? null, true)
  return {
    services,
    detail,
    runs,
    supported,
    canStart,
    canConfigure,
    discovering,
    draft,
    lastBuilt,
    agent,
    available,
    own,
    credits,
    checkout,
    appOff,
    inApp,
    where,
    branchState,
    resolved,
    small,
    permission,
    ...builtChoice,
    branch,
  }
}

function openDefaultsForBuild(opts: {
  detail: ReturnType<typeof useBuildStartSetup>["detail"]
  agent: StartAgent
  draft: ReturnType<typeof useBuildDraftState>
  services: ReturnType<typeof useBuildStartSetup>["services"]
}): void {
  if (opts.detail) {
    keepBuildDraft(opts.detail.id, {
      agent: opts.agent,
      where: opts.draft.chosenWhere,
      files: opts.draft.files,
      picks: opts.draft.agentPicks,
      branch: opts.draft.pickedBranch,
    })
  }
  if (opts.agent !== "other") opts.services?.openSettings?.(opts.agent)
}

function useBuildScheduleState(
  initialWhen: BuildWhenMode | undefined,
  inApp: boolean,
  planApproved: boolean | undefined,
  baseActionLabel: string,
) {
  const [whenMode, setWhenMode] = useState<BuildWhenMode>(initialWhen ?? "now")
  const [scheduleStartAt, setScheduleStartAt] = useState<number>(() => {
    const next = new Date(Date.now() + 60 * 60 * 1000)
    next.setMinutes(0, 0, 0)
    return next.getTime()
  })
  const scheduling = inApp && whenMode === "later"
  const scheduleTimeShort = toLocalTimeInput(scheduleStartAt)
  const actionLabel = scheduling
    ? planApproved === false
      ? `Approve & schedule · ${scheduleTimeShort}`
      : `Schedule build · ${scheduleTimeShort}`
    : baseActionLabel
  const scheduleNote = scheduling
    ? `${planApproved === false ? "Approves the Plan now · s" : "S"}tarts automatically ${formatScheduleWhen(scheduleStartAt)} while QualityLayer is running.`
    : null
  return {
    whenMode,
    setWhenMode,
    scheduleStartAt,
    setScheduleStartAt,
    scheduling,
    actionLabel,
    scheduleNote,
  }
}

export function useImplementStartModel(props: ImplementStartProps) {
  const {
    task,
    planned,
    flow,
    onCopy,
    onStarted,
    onConfirmStart,
    confirmLabel,
    saveAttachments = uploadHandoffAttachments,
  } = props
  const setup = useBuildStartSetup(task, planned, flow)
  const { draft, detail, runs, services, agent, inApp, where, lastBuilt } = setup
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const attempt = useRef<{ key: string; id: string; worktreePath?: string }>({ key: "", id: "" })
  const whereId = useId()
  const [copyState, setCopyState] = useState<{ key: string; text: string; copied: boolean } | null>(
    null,
  )
  const [copying, setCopying] = useState(false)
  const copyActive = useRef(false)
  const selection = buildSelectionFor({
    inApp,
    answers: where,
    agent,
    choice: setup.choice,
    resolved: setup.resolved,
  })
  const baseActionLabel = buildActionLabel(
    confirmLabel,
    onConfirmStart !== undefined,
    inApp,
    selection,
  )
  const {
    whenMode,
    setWhenMode,
    scheduleStartAt,
    setScheduleStartAt,
    scheduling,
    actionLabel,
    scheduleNote,
  } = useBuildScheduleState(props.initialWhen, inApp, props.planApproved, baseActionLabel)
  const promptFor = (attached: readonly string[]) => formatBuildPrompt(task, attached)
  const previewKey = JSON.stringify([
    task,
    draft.files.map((file) => [file.name, file.size, file.lastModified]),
  ])
  const previewText = promptFor(draft.files.map((file) => file.name))
  const done = copyState?.key === previewKey && copyState.copied
  const reason: string | null = inApp
    ? startReason({
        opened: detail !== null,
        canStart: setup.canStart,
        discovering: setup.discovering,
        available: setup.available,
        reading: setup.branch.loading,
        resolved: setup.resolved,
      })
    : null
  const blocked = inApp ? reason !== null || starting || copying : starting || copying
  const { readyPaths, savedPaths } = useBuildAttachmentCache(draft.files, saveAttachments)
  const rememberBuildAgent = () => {
    if (isNativeAgent(agent) && lastBuilt !== agent)
      services?.saveConfig({ implement: { lastAgent: agent } }).catch(() => {})
  }
  const copy = () =>
    blocked || copyActive.current
      ? Promise.resolve()
      : runBuildCopy({
          copyActive,
          setCopying,
          setProblem,
          onConfirmStart,
          selection,
          readyPaths,
          savedPaths,
          promptFor,
          onCopy,
          previewKey,
          setCopyState,
          services,
          detail,
        })
  const start = () =>
    blocked || agent === "other" || !inApp
      ? Promise.resolve()
      : runBuildStart({
          agent,
          runs,
          detail,
          checkout: setup.checkout,
          choice: setup.choice,
          resolved: setup.resolved,
          fileRevision: draft.fileRevision,
          attempt,
          files: draft.files,
          completed: draft.completed,
          onConfirmStart,
          selection,
          setStarting,
          setProblem,
          rememberBuildAgent,
          onStarted,
        })
  const schedule = () =>
    blocked || agent === "other" || !inApp
      ? Promise.resolve()
      : runBuildSchedule({
          agent,
          detail,
          checkout: setup.checkout,
          choice: setup.choice,
          resolved: setup.resolved,
          startAt: scheduleStartAt,
          completed: draft.completed,
          onConfirmStart,
          selection,
          setStarting,
          setProblem,
          rememberBuildAgent,
          onStarted,
        })
  const openModelDefaults = () => openDefaultsForBuild({ detail, agent, draft, services })
  const activeRun = runs?.runs.find((run) => detail !== null && buildRunForTask(run, detail.id))
  return {
    ...setup,
    setAgent: draft.setAgent,
    setChosenWhere: draft.setChosenWhere,
    starting,
    whenMode,
    setWhenMode,
    scheduleStartAt,
    setScheduleStartAt,
    scheduling,
    scheduleNote,
    files: draft.files,
    setFiles: draft.setFiles,
    setFileRevision: draft.setFileRevision,
    problem,
    setAgentPicks: draft.setAgentPicks,
    whereId,
    contested: detail?.checkoutBusy ?? null,
    setPickedBranch: draft.setPickedBranch,
    copyState,
    copying,
    actionLabel,
    previewKey,
    previewText,
    done,
    reason,
    blocked,
    copy,
    start,
    schedule,
    openModelDefaults,
    activeRun,
  }
}
