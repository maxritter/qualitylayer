import { useEffect, useId, useMemo, useRef, useState } from "react"
import type { AgentHealth } from "../core/agents/health-types.ts"
import type { HistorySession } from "../core/agents/history-sessions.ts"
import type {
  Config,
  DefaultsAgent,
  PlanningDefaults,
  PlanningLaunch,
} from "../core/config-values.ts"
import { pickProblem } from "../core/interaction-docs/attachment-rules.ts"
import { reviewTarget } from "../core/review/review-only.ts"
import type {
  FactoryBrowserApi,
  FactoryLaunchSelection,
  FactorySpec,
} from "../factory-contracts.ts"
import { type AgentHistoryApi, agentHistoryApi } from "./agent-history-api.ts"
import type { Project, SubagentModels } from "./api.ts"
import { factoryApi as defaultFactoryApi } from "./api-factories.ts"
import type { FactoryStart } from "./app-workspace.ts"
import { runNewTaskCopy, runNewTaskResume, runNewTaskStart } from "./new-task-actions.ts"
import { formatNewTaskPrompt, type NewTaskKind, type NewTaskStart } from "./new-task-copy.tsx"
import { deriveNewTaskComputed } from "./new-task-derived.ts"
import { useTaskFactory } from "./new-task-factory.ts"
import { type TicketApi, ticketApi, useTicket, workName } from "./new-task-link.tsx"
import {
  firstTarget,
  type NewTaskDraft,
  PASTED_PLAN_FILE,
  unfinishedNewTaskDraft,
  useFolderBranch,
  useFolderSessions,
  useRequestText,
  useSavedPaths,
  withPick,
} from "./new-task-state.ts"
import type { ProjectFolderApi, ProjectTarget } from "./ProjectPicker.tsx"
import { rememberedStart } from "./planning-start.ts"
import type { AgentLaunchValue } from "./run/AgentLaunchFields.tsx"
import type { PlannerPick } from "./run/ExtraPlanners.tsx"
import { INITIAL_BRANCH_STATE, type LaunchBranchState } from "./run/LaunchBranch.tsx"
import { type RunWindow, useOptionalRuns } from "./run-context.tsx"
import type { RunSupport } from "./runs-api.ts"
import { uploadHandoffAttachments } from "./runs-api.ts"
import { useCreditsNote } from "./sidebar/use-credits-note.ts"

export type NewTaskProps = {
  config: Config
  installed: SubagentModels[] | null | undefined
  initialAgent?: DefaultsAgent | null
  initialKind?: "task" | "chat" | "review"
  /** The factory whose page opened the card: chosen from the start, in the App that runs it. */
  initialFactory?: Pick<FactoryStart, "id" | "name" | "taskTypes"> | null
  projects: Project[]
  project?: string
  prompt: string
  onPrompt: (text: string) => void
  onCopy:
    | ((text: string, note: string) => void)
    | ((text: string, note: string) => Promise<boolean>)
  onStarted?: (run: RunWindow) => void
  onClose: () => void
  runSupport?: RunSupport
  folderApi?: ProjectFolderApi
  selectedTarget?: ProjectTarget | null
  onTarget?: (target: ProjectTarget) => void
  onRememberPlanning?: (choice: PlanningLaunch) => Promise<void>
  draft?: NewTaskDraft | null
  onDraft?: (draft: NewTaskDraft | null) => void
  saveAttachments?: (files: File[]) => Promise<string[]>
  currentBranch?: string | null
  historyApi?: AgentHistoryApi
  tickets?: TicketApi
  /** The agents' last health and sign-in results; signed-out agents are marked in the agent list. */
  agentHealth?: () => Promise<AgentHealth[]>
  /** Always starts in the App: the card on Home has no other way. */
  inApp?: boolean
  /** Optional FactoryBrowserApi override (defaults to live HTTP client; silent on Day-1 repos). */
  factoryApi?: FactoryBrowserApi
}

function useNewTaskFields(
  props: NewTaskProps,
  chatCard: boolean,
  held: NewTaskDraft | null,
  remembered: PlanningLaunch | undefined,
) {
  const [prompt, onPrompt] = useRequestText(chatCard, props.prompt, props.onPrompt)
  const [taskKind, setKind] = useState<"feature" | "bugfix">(
    held?.kind === "bugfix" ? "bugfix" : "feature",
  )
  // A Chat and a Review card are their own kind: no Feature or Bugfix row, no kept draft.
  const kind: NewTaskKind = chatCard
    ? props.initialKind === "review"
      ? "review"
      : "chat"
    : taskKind
  const [startMode, setStartMode] = useState<NewTaskStart>(held?.start ?? "plan")
  const [chosenWhere, setChosenWhere] = useState<"app" | "terminal">(
    props.initialAgent === "other"
      ? "terminal"
      : props.inApp || props.initialFactory
        ? "app"
        : (held?.where ?? remembered?.runWhere ?? "app"),
  )
  const [files, setFiles] = useState<File[]>(held?.files ?? [])
  const [fileRevision, setFileRevision] = useState(0)
  const [asked, setAsked] = useState<DefaultsAgent | null>(
    props.initialAgent && props.initialAgent !== "other"
      ? props.initialAgent
      : (held?.agent ?? null),
  )
  const [picks, setPicks] = useState<Partial<Record<DefaultsAgent, Partial<PlanningDefaults>>>>(
    held?.picks ?? {},
  )
  const [target, setTarget] = useState<ProjectTarget | null>(() =>
    firstTarget(props.projects, props.project, props.selectedTarget),
  )
  const [branchState, setBranchState] = useState<LaunchBranchState>(
    held?.branch ?? { ...INITIAL_BRANCH_STATE, works: remembered?.works ?? "checkout" },
  )
  const [factoryId, setFactoryId] = useState<string>(
    props.initialFactory?.id ?? held?.factoryId ?? "",
  )
  const [factoryParams, setFactoryParams] = useState<Record<string, string | boolean | number>>(
    // Kept overrides belong to the factory they were made for.
    (props.initialFactory?.id ?? held?.factoryId) === held?.factoryId
      ? (held?.factoryParams ?? {})
      : {},
  )
  useEffect(() => {
    if (chatCard) return
    props.onDraft?.(
      unfinishedNewTaskDraft(prompt, {
        request: prompt,
        where: chosenWhere,
        kind,
        start: startMode,
        files,
        agent: asked,
        picks,
        branch: branchState,
        ...(factoryId ? { factoryId } : {}),
        ...(Object.keys(factoryParams).length > 0 ? { factoryParams } : {}),
      }),
    )
  }, [
    chatCard,
    props.onDraft,
    prompt,
    chosenWhere,
    kind,
    startMode,
    files,
    asked,
    picks,
    branchState,
    factoryId,
    factoryParams,
  ])
  return {
    prompt,
    onPrompt,
    taskKind,
    setKind,
    kind,
    startMode,
    setStartMode,
    chosenWhere,
    setChosenWhere,
    files,
    setFiles,
    fileRevision,
    setFileRevision,
    asked,
    setAsked,
    picks,
    setPicks,
    target,
    setTarget,
    branchState,
    setBranchState,
    factoryId,
    setFactoryId,
    factoryParams,
    setFactoryParams,
  }
}

function addLaunchFiles(opts: {
  plan: boolean
  picked: FileList | File[]
  files: File[]
  blocked: boolean
  setProblem: (p: string | null) => void
  setFiles: (files: File[]) => void
  setFileRevision: React.Dispatch<React.SetStateAction<number>>
}): void {
  if (opts.blocked || !opts.picked.length) return
  const next = [...opts.files, ...Array.from(opts.picked)]
  const found =
    pickProblem(next, { plan: opts.plan })?.replace("to a comment", "to this launch") ?? null
  opts.setProblem(found)
  if (!found) {
    opts.setFiles(next)
    opts.setFileRevision((value) => value + 1)
  }
}

function useNewTaskCallbacks(opts: {
  fields: ReturnType<typeof useNewTaskFields>
  computed: ReturnType<typeof deriveNewTaskComputed>
  canStart: boolean
  starting: boolean
  copying: boolean
  onTarget?: (target: ProjectTarget) => void
  setProblem: (p: string | null) => void
}) {
  const { fields, computed, canStart, starting, copying, onTarget, setProblem } = opts
  const addFiles = (picked: FileList | File[]) =>
    addLaunchFiles({
      picked,
      plan: computed.existing,
      files: fields.files,
      blocked: starting || copying || (computed.inApp && !canStart),
      setProblem,
      setFiles: fields.setFiles,
      setFileRevision: fields.setFileRevision,
    })
  const chooseTarget = (selected: ProjectTarget) => {
    // A built-in factory is there in every repository; one of a repository's own is not.
    if (selected.path !== fields.target?.path && !fields.factoryId.startsWith("ql/")) {
      fields.setFactoryId("")
      fields.setFactoryParams({})
    }
    fields.setTarget(selected)
    onTarget?.(selected)
    setProblem(null)
  }
  const changeAgent = (patch: Partial<AgentLaunchValue>) => {
    if (patch.agent) fields.setAsked(patch.agent)
    fields.setPicks((current) =>
      withPick(current, patch.agent ?? computed.agent, patch, patch.agent !== undefined),
    )
  }
  return { addFiles, chooseTarget, changeAgent }
}

function runSupportFlags(
  runSupport: RunSupport | undefined,
  runs: ReturnType<typeof useOptionalRuns>,
) {
  return {
    supported: runSupport?.supported === true && runs !== null,
    canStart: runSupport?.canStart === true,
    canConfigure: runSupport?.canConfigure === true,
  }
}

function targetPath(target: ProjectTarget | null): string | null {
  return target && target.available !== false ? target.path : null
}

/** A factory made for one kind of work decides it: Hotfix always starts a bug fix. */
function decidedKind(
  spec: Partial<Pick<FactorySpec, "taskTypes">> | null | undefined,
): "feature" | "bugfix" | undefined {
  return spec?.taskTypes?.length === 1 ? spec.taskTypes[0] : undefined
}

export function useNewTaskModel(props: NewTaskProps) {
  const {
    config,
    initialKind,
    prompt: taskPrompt,
    onCopy,
    onClose,
    runSupport,
    folderApi,
    onTarget,
    onStarted,
    onRememberPlanning,
    draft,
    onDraft,
    saveAttachments = uploadHandoffAttachments,
    currentBranch,
    historyApi = agentHistoryApi,
    tickets = ticketApi,
  } = props
  const runs = useOptionalRuns()
  const { supported, canStart, canConfigure } = runSupportFlags(runSupport, runs)
  // A Review card works as a Chat card does (one step, nothing to plan), under its own words.
  const chatCard = initialKind === "chat" || initialKind === "review"
  const held = useRef(chatCard ? null : unfinishedNewTaskDraft(taskPrompt, draft)).current
  const remembered = rememberedStart(config, runs?.runs ?? [])
  const fields = useNewTaskFields(props, chatCard, held, remembered)
  const [starting, setStarting] = useState(false)
  const [resuming, setResuming] = useState<string | null>(null)
  const [copying, setCopying] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const attempt = useRef({ key: "", id: "" })
  const startedChat = useRef(false)
  const [choosingFolder, setChoosingFolder] = useState(false)
  const branchPath = targetPath(fields.target)
  const shownBranch = useFolderBranch(folderApi?.projectFolder, branchPath, currentBranch)
  const factoriesClient = props.factoryApi ?? defaultFactoryApi
  // A Chat runs on no factory. A review is offered one once a pull request is named, and a review
  // factory already chosen waits for that pull request.
  const reviewed = initialKind === "review" ? reviewTarget(fields.prompt) : null
  const namesPullRequest = reviewed !== null && "pr" in reviewed
  const reviewFactory = initialKind === "review" && fields.factoryId !== ""
  const takesFactory = !chatCard || namesPullRequest || reviewFactory
  const factoryTarget = takesFactory && branchPath !== null ? fields.target : null
  const targetProjectId = factoryTarget?.project.id ?? null

  const factoryState = useTaskFactory(
    factoriesClient,
    targetProjectId,
    fields.factoryId,
    factoryTarget?.path,
    chatCard ? "review" : "task",
    props.initialFactory,
  )
  const { id: effectiveFactoryId, catalog, detail } = factoryState
  // The factory the card was opened for says so itself, before a repository is chosen.
  const opened = props.initialFactory?.id === fields.factoryId ? props.initialFactory : undefined
  // Its own agent gets a chosen factory by name; without one the repository's default is the App's.
  const runsFactory = !chatCard && (fields.chosenWhere === "app" || fields.factoryId !== "")
  const onlyKind = runsFactory ? decidedKind(detail?.spec ?? opened) : undefined
  const kind: NewTaskKind = onlyKind ?? fields.kind
  const explicit =
    takesFactory &&
    fields.chosenWhere === "app" &&
    Boolean(fields.factoryId || Object.keys(fields.factoryParams).length)
  const needsPullRequest = explicit && reviewFactory && !namesPullRequest
  const factoryBlocked = explicit && (!detail || needsPullRequest)
  const factorySelection: FactoryLaunchSelection | undefined =
    explicit && targetProjectId && catalog && detail
      ? {
          ref: {
            projectId: targetProjectId,
            checkoutId: catalog.checkoutId,
            factoryId: effectiveFactoryId,
          },
          definitionDigest: detail.treeDigest,
          overlayRevision: detail.overlayRevision ?? "",
          parameters: fields.factoryParams,
        }
      : undefined

  const setFactoryParam = (id: string, value: string | boolean | number) => {
    fields.setFactoryParams((prev) => ({ ...prev, [id]: value }))
  }
  const [planners, setPlanners] = useState<PlannerPick[]>([])
  const [copied, setCopied] = useState<{ key: string; text: string } | null>(null)
  const fieldId = useId()
  const pastes = !chatCard && fields.startMode === "existing"
  const ticket = useTicket(kind === "chat" || pastes ? "" : fields.prompt, tickets)
  const computed = deriveNewTaskComputed({
    named: workName(fields.prompt, ticket),
    props,
    kind,
    startMode: fields.startMode,
    chosenWhere: fields.chosenWhere,
    prompt: fields.prompt,
    files: fields.files,
    asked: fields.asked,
    picks: fields.picks,
    target: fields.target,
    choosingFolder,
    branchState: fields.branchState,
    planners,
    remembered,
    runs,
    starting,
    resuming,
    copying,
    copied,
  })
  const launchFiles = useMemo(
    () =>
      computed.existing && computed.pasted
        ? [new File([fields.prompt], PASTED_PLAN_FILE, { type: "text/plain" }), ...fields.files]
        : fields.files,
    [computed.existing, computed.pasted, fields.prompt, fields.files],
  )
  const credits = useCreditsNote(computed.own ?? undefined)
  const sessions = useFolderSessions(historyApi, branchPath, kind === "chat" && computed.inApp)
  const savedPaths = useSavedPaths(launchFiles, saveAttachments)
  const promptFor = (attached: readonly string[]) =>
    formatNewTaskPrompt({
      attached,
      existing: computed.existing,
      pasted: computed.pasted,
      planFile: computed.planFile,
      launchFiles,
      kind,
      chosenPlanners: computed.chosenPlanners,
      empty: computed.empty,
      prompt: fields.prompt,
      factory: fields.factoryId,
    })
  const previewText = promptFor(launchFiles.map((file) => file.name))
  const { addFiles, chooseTarget, changeAgent } = useNewTaskCallbacks({
    fields,
    computed,
    canStart,
    starting,
    copying,
    onTarget,
    setProblem,
  })
  const start = () =>
    computed.startBlocked || factoryBlocked
      ? Promise.resolve()
      : runNewTaskStart({
          agent: computed.agent,
          own: computed.own,
          target: fields.target,
          runs,
          existing: computed.existing,
          pasted: computed.pasted,
          prompt: fields.prompt,
          kind,
          resolved: computed.resolved,
          values: computed.values,
          fromPlan: computed.fromPlan,
          chosenPlanners: computed.chosenPlanners,
          factory: factorySelection,
          remembered,
          fileRevision: fields.fileRevision,
          attempt,
          ticket,
          launchFiles,
          chatCard,
          startedChat,
          setStarting,
          setProblem,
          setFiles: fields.setFiles,
          onPrompt: fields.onPrompt,
          onDraft,
          onStarted,
          onClose,
        })
  const resume = (session: HistorySession) =>
    resuming !== null || starting
      ? Promise.resolve()
      : runNewTaskResume({
          session,
          runs,
          target: fields.target,
          historyApi,
          startedChat,
          setResuming,
          setProblem,
          onStarted,
          onClose,
        })
  const copy = () =>
    computed.copyBlocked
      ? Promise.resolve()
      : runNewTaskCopy({
          previewKey: computed.previewKey,
          savedPaths,
          promptFor,
          onCopy,
          onRememberPlanning,
          setCopying,
          setProblem,
          setCopied,
        })

  return {
    ...computed,
    ...fields,
    kind,
    onlyKind,
    needsPullRequest,
    reviewFactory,
    startBlocked: computed.startBlocked || factoryBlocked,
    supported,
    canStart,
    canConfigure,
    chatCard,
    starting,
    resuming,
    copying,
    problem,
    setProblem,
    startedChat,
    chooseTarget,
    setChoosingFolder,
    shownBranch,
    planners,
    setPlanners,
    copied,
    fieldId,
    ticket,
    credits,
    sessions,
    previewText,
    addFiles,
    changeAgent,
    factoryState,
    selectedFactorySpec: detail?.spec ?? null,
    effectiveFactoryId,
    setFactoryParam,
    start,
    resume,
    copy,
  }
}
