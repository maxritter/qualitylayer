import { useId, useMemo, useRef, useState } from "react"
import type { AgentHealth } from "../core/agents/health-types.ts"
import type { HistorySession } from "../core/agents/history-sessions.ts"
import type { Config, DefaultsAgent, PlanningLaunch } from "../core/config-values.ts"
import { pickProblem } from "../core/interaction-docs/attachment-rules.ts"
import type { FactoryBrowserApi } from "../factory-contracts.ts"
import { type AgentHistoryApi, agentHistoryApi } from "./agent-history-api.ts"
import type { Project, SubagentModels } from "./api.ts"
import type { FactoryStart } from "./app-workspace.ts"
import { runNewTaskCopy, runNewTaskResume, runNewTaskStart } from "./new-task-actions.ts"
import { formatNewTaskPrompt, type NewTaskKind } from "./new-task-copy.tsx"
import { deriveNewTaskComputed } from "./new-task-derived.ts"
import { useFactoryChoice } from "./new-task-factory-choice.ts"
import { useNewTaskFields } from "./new-task-fields.ts"
import { type TicketApi, ticketApi, useTicket, workName } from "./new-task-link.tsx"
import { useNewTaskShared } from "./new-task-shared.tsx"
import {
  type NewTaskDraft,
  PASTED_PLAN_FILE,
  unfinishedNewTaskDraft,
  useFolderBranch,
  useFolderSessions,
  useSavedPaths,
  withPick,
} from "./new-task-state.ts"
import type { SharedPlan } from "./open-shared/OpenSharedDialog.tsx"
import type { ProjectFolderApi, ProjectTarget } from "./ProjectPicker.tsx"
import { rememberedStart } from "./planning-start.ts"
import type { AgentLaunchValue } from "./run/AgentLaunchFields.tsx"
import type { PlannerPick } from "./run/ExtraPlanners.tsx"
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
  /** The plan chosen in Open shared: the card opens with it filled in. */
  initialShared?: SharedPlan | null
  /** A pasted link that is no plan goes on in Open shared. */
  onOpenShared?: (link: string) => void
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

/** What the request names: a plan somebody shared, a ticket behind a link, or the person's own words. */
function useStartingPoint(
  fields: ReturnType<typeof useNewTaskFields>,
  opts: {
    chatCard: boolean
    /** A Chat reads no link. */
    reads: boolean
    tickets: TicketApi
    onProblem: (problem: string | null) => void
  },
) {
  const { chatCard, reads, tickets, onProblem } = opts
  const existing = !chatCard && fields.startMode === "existing"
  const pastedShared = useNewTaskShared(fields, { enabled: !chatCard, onProblem })
  const shared = existing ? fields.shared : null
  const ticket = useTicket(reads && !existing ? fields.prompt : "", tickets)
  const named = shared?.preview.title ?? workName(fields.prompt, ticket)
  return { pastedShared, shared, ticket, named }
}

/** The attached files, after the plan the task starts from. */
function useLaunchFiles(
  shared: SharedPlan | null,
  { existing, pasted }: { existing: boolean; pasted: boolean },
  { prompt, files }: { prompt: string; files: File[] },
): File[] {
  return useMemo(() => {
    if (shared) return [shared.file, ...files]
    return existing && pasted
      ? [new File([prompt], PASTED_PLAN_FILE, { type: "text/plain" }), ...files]
      : files
  }, [shared, existing, pasted, prompt, files])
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
  const { factoryState, factorySelection, ...factory } = useFactoryChoice({
    props,
    fields,
    chatCard,
    onDisk: branchPath !== null,
  })
  const kind: NewTaskKind = factory.onlyKind ?? fields.kind
  const [planners, setPlanners] = useState<PlannerPick[]>([])
  const [copied, setCopied] = useState<{ key: string; text: string } | null>(null)
  const fieldId = useId()
  const { pastedShared, shared, ticket, named } = useStartingPoint(fields, {
    ...{ chatCard, tickets, reads: kind !== "chat", onProblem: setProblem },
  })
  const computed = deriveNewTaskComputed({
    named,
    shared,
    hold: pastedShared.hold,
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
  const launchFiles = useLaunchFiles(shared, computed, fields)
  const credits = useCreditsNote(computed.own ?? undefined)
  const sessions = useFolderSessions(historyApi, branchPath, kind === "chat" && computed.inApp)
  const savedPaths = useSavedPaths(launchFiles, saveAttachments)
  const promptFor = (attached: readonly string[]) =>
    formatNewTaskPrompt({
      attached,
      existing: computed.existing,
      pasted: computed.pasted,
      planFile: shared?.file ?? computed.planFile,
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
    computed.startBlocked || factory.blocked
      ? Promise.resolve()
      : runNewTaskStart({
          agent: computed.agent,
          own: computed.own,
          target: fields.target,
          runs,
          existing: computed.existing,
          pasted: computed.pasted,
          shared: shared !== null,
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
          clearFiles: () => {
            fields.setFiles([])
            fields.setShared(null)
          },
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
    /** The shared plan the task starts from, while an existing plan is what it starts from. */
    shared,
    pastedShared,
    onOpenShared: props.onOpenShared,
    kind,
    onlyKind: factory.onlyKind,
    needsPullRequest: factory.needsPullRequest,
    reviewFactory: factory.reviewFactory,
    startBlocked: computed.startBlocked || factory.blocked,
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
    selectedFactorySpec: factoryState.detail?.spec ?? null,
    effectiveFactoryId: factoryState.id,
    setFactoryParam: factory.setFactoryParam,
    start,
    resume,
    copy,
  }
}
