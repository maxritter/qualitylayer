import { useEffect, useRef, useState } from "react"
import { type FactoryStageDef, STANDARD_FACTORY_ID } from "../factory-contracts.ts"
import { isTaskDraftTarget, type MessageDraft } from "./agent-window/conversation/context-draft.ts"
import type { TaskDetail } from "./api.ts"
import { artifactFileOfView } from "./artifact/TaskArtifact.tsx"
import { setDocumentFullSize, setDocumentRecord, setDocumentReturn } from "./docs/mode.ts"
import { useFocus, useQuestionCard } from "./FocusQuestion.tsx"
import { useFollowOpenedGate } from "./gate-follow.ts"
import type { Route } from "./hooks-route.ts"
import { defaultDoc, pendingGate } from "./model.ts"
import { factoryStageDoc } from "./model-tabs.ts"
import { openQuickAsk } from "./quick-ask/store.ts"
import { passageMark } from "./quick-ask/task-marks.ts"
import type { ReaderMark } from "./reader/DocReader.tsx"
import { questionActionsFor } from "./task-view/question-actions.ts"
import { useBuildHandoff } from "./task-view/useBuildHandoff.ts"
import { useTaskApproval } from "./task-view/useTaskApproval.ts"
import { useTaskDocReaderState, useTaskViewModeAndData } from "./task-view-data.ts"
import { deriveTaskViewState } from "./task-view-derived.ts"
import { goToTaskStatus, isTurnFocusActive, useTaskTurnFocus } from "./task-view-hooks.ts"
import { useTaskDocMenu, useTaskJumpMarks, useTaskRecordActions } from "./task-view-marks.tsx"
import { usePinnedHeader } from "./task-view-pinned-header.ts"
import { type TaskViewProps, TOP_BAR_TOOLS } from "./task-view-types.ts"
import { useTurnSnapshot } from "./turn/projection.ts"

/** Replaces the history entry only when asked, so ordinary navigation keeps `go(route)`. */
function goTask(go: (route: Route, replace?: boolean) => void, route: Route, replace: boolean) {
  if (replace) go(route, true)
  else go(route)
}

/** Whether a stage is the one behind this step's page. */
function standsBehind(stage: FactoryStageDef, view: string): boolean {
  if (stage.surface === "plan") return view.endsWith("plan.md")
  if (stage.surface === "build") return view === "checkpoint" || view === "implement"
  return stage.surface === "verify" && view === "verify"
}

/** The stage a custom factory runs behind a step's page; Standard's pages name none. */
function customStageBehind(task: TaskDetail, view: string): FactoryStageDef | undefined {
  const run = task.factoryRun
  if (!run || run.factoryId === STANDARD_FACTORY_ID) return undefined
  return Object.values(run.pinnedSpec.blueprint.stages).find((stage) => standsBehind(stage, view))
}

type ViewMode = ReturnType<typeof useTaskViewModeAndData>

function openStage(m: ViewMode, go: TaskViewProps["go"], stageId: string, replace: boolean) {
  const stage = m.task.factoryRun?.pinnedSpec.blueprint.stages[stageId]
  setDocumentRecord(null)
  setDocumentFullSize(false)
  setDocumentReturn(null)
  // The stage's own page: Fix opens the build page from the Plan and from Verify alike.
  const doc = stage ? factoryStageDoc(m.task, stage) : m.view
  goTask(go, { view: "task", id: m.task.id, doc, stageId }, replace)
}

function rememberReturn(m: ViewMode) {
  if (m.readingFrom?.taskId !== m.task.id) setDocumentReturn({ taskId: m.task.id, view: m.view })
}

/** Reading an artifact remembers where it was opened from, so closing it returns there. */
function readArtifact(m: ViewMode) {
  if (m.artifactFile === null) {
    m.artifactReturnFull.current = m.fullDocument
    m.artifactReturnReading.current = m.readingFrom
    rememberReturn(m)
  }
  setDocumentFullSize(true)
}

function useTaskNavigation(m: ViewMode, closed: boolean, go: TaskViewProps["go"]) {
  const openRef = useRef<(next: string, replace?: boolean) => void>(() => {})
  const turnFocusState = useTaskTurnFocus({
    task: m.task,
    visibleTask: m.visibleTask,
    view: m.view,
    fullDocument: m.fullDocument,
    open: (next, replace) => openRef.current(next, replace),
  })
  const open = (next: string, replace = false) => {
    turnFocusState.setTurnFocus(null)
    if (next.startsWith("stage:")) {
      openStage(m, go, next.slice("stage:".length), replace)
      return
    }
    setDocumentRecord(null)
    setDocumentFullSize(false)
    if (artifactFileOfView(next) !== null) readArtifact(m)
    else if (next !== m.view) setDocumentReturn(null)
    const stageId = customStageBehind(m.task, next)?.id
    goTask(
      go,
      { view: "task", id: m.task.id, doc: next, ...(stageId !== undefined ? { stageId } : {}) },
      replace,
    )
  }
  openRef.current = open
  useFollowOpenedGate(pendingGate(m.task), closed, () => {
    const target = defaultDoc(m.task)
    if (target !== m.view && artifactFileOfView(m.view) === null) open(target)
  })
  const openDoc = (nextDoc: string, heading?: string) => {
    turnFocusState.setTurnFocus(null)
    rememberReturn(m)
    setDocumentFullSize(true)
    go({
      view: "task",
      id: m.task.id,
      doc: nextDoc,
      ...(heading !== undefined ? { at: heading } : {}),
    })
  }
  return { open, openDoc, turnFocusState }
}

function useTaskApprovalAndHandoff(
  props: TaskViewProps,
  m: ViewMode,
  open: (next: string) => void,
) {
  const { planControls, api, reload, onQuestionAnswer, onBuildLaunch, onRail } = props
  const questionActions = questionActionsFor({ api, task: m.task, reload, onQuestionAnswer })
  const approval = useTaskApproval({
    api,
    task: m.task,
    view: m.view,
    answers: m.answers,
    flush: m.flush,
    clear: m.clear,
    reload,
    foreground: m.foreground,
    mounted: m.mounted,
    openStart: () => open("implement"),
    onBuildLaunch,
    showBuild: () => {
      m.terminalLayout?.setPanel("terminal")
      onRail(true)
    },
  })
  const handoff = useBuildHandoff({
    api,
    task: m.task,
    view: m.view,
    windows: m.windows,
    planControls,
    answers: m.answers,
    flush: m.flush,
    reload,
    approval,
  })
  const openBuildChoiceRef = useRef(approval.openBuildChoice)
  openBuildChoiceRef.current = approval.openBuildChoice
  useEffect(() => {
    const onBuildOptions = (event: Event) => {
      if ((event as CustomEvent<string>).detail === m.task.id) openBuildChoiceRef.current()
    }
    const onBuildSchedule = (event: Event) => {
      if ((event as CustomEvent<string>).detail === m.task.id)
        openBuildChoiceRef.current(undefined, { schedule: true })
    }
    window.addEventListener("qualitylayer:build-options", onBuildOptions)
    window.addEventListener("qualitylayer:build-schedule", onBuildSchedule)
    return () => {
      window.removeEventListener("qualitylayer:build-options", onBuildOptions)
      window.removeEventListener("qualitylayer:build-schedule", onBuildSchedule)
    }
  }, [m.task.id])
  return { questionActions, approval, handoff }
}

/** The words as a comment on the document, for an agent whose window the App does not reach. */
const leaveOnDocument =
  (api: TaskViewProps["api"], task: string, doc: string, reload: () => void) =>
  async ({ text, files, context }: MessageDraft) => {
    const { quote = "", section, passage } = context ?? {}
    await api.documentComment(
      task,
      { doc, quote: quote.slice(0, 2000), remark: text, section, ...passage },
      files,
    )
    reload()
  }

export function useTaskViewController(props: TaskViewProps) {
  const { contextTarget, api, go, reload } = props
  const m = useTaskViewModeAndData(props)
  const [diffOpen, setDiffOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const docState = useTaskDocReaderState({
    task: m.task,
    view: m.view,
    isDoc: m.isDoc,
    fileReader: m.fileReader,
    contentMarkdown: m.content.data?.markdown,
    sectionsData: m.sections.data,
  })
  const markTarget =
    contextTarget !== undefined && isTaskDraftTarget(contextTarget, m.task) ? contextTarget : null
  const markPassage = (mark: ReaderMark, page = m.view) => {
    if (markTarget === null) return
    openQuickAsk({
      ...passageMark(m.task, markTarget, page, mark),
      ...(page.endsWith(".md") ? { leave: leaveOnDocument(api, m.task.id, page, reload) } : {}),
    })
  }
  const back = useTaskJumpMarks(m.task.id, go)
  const tabTurn = useTurnSnapshot(m.task.id)
  const derived = deriveTaskViewState({
    task: m.task,
    view: m.view,
    isDoc: m.isDoc,
    stepDoc: m.stepDoc,
    readsFile: m.readsFile,
    turnLayoutReady: m.turnLayoutReady,
    contentData: m.content.data,
    answers: m.answers,
    tabTurn,
    statusNow: Date.now(),
  })
  const docMenu = useTaskDocMenu({
    closed: derived.closed,
    markTarget,
    source: m.stepDoc?.markdown ?? docState.markdown,
    markPassage,
  })
  const { open, openDoc, turnFocusState } = useTaskNavigation(m, derived.closed, go)
  const { questionActions, approval, handoff } = useTaskApprovalAndHandoff(props, m, open)
  const actions = useTaskRecordActions({
    api,
    task: m.task,
    reload,
    windows: m.windows,
    go,
    setConfirmDelete,
  })
  const focus = useFocus(m.task, m.view)
  const card = useQuestionCard()
  const pinned = usePinnedHeader(docState.scroller)
  const [topBar, setTopBar] = useState<HTMLElement | null>(null)
  useEffect(() => {
    setTopBar(m.compact ? document.getElementById(TOP_BAR_TOOLS) : null)
  }, [m.compact])
  const goToStatus = () =>
    goToTaskStatus({
      task: m.task,
      visibleTask: m.visibleTask,
      view: m.view,
      scroller: docState.scroller,
      open,
      revealQuestion: turnFocusState.revealQuestion,
    })
  const activeTurnFocus = isTurnFocusActive({
    turnFocus: turnFocusState.turnFocus,
    taskId: m.task.id,
    view: m.view,
    focusNavigation: turnFocusState.focusNavigation,
    focusQuestions: turnFocusState.focusQuestions,
  })
    ? (turnFocusState.turnFocus ?? undefined)
    : undefined
  return {
    ...m,
    diffOpen,
    setDiffOpen,
    confirmDelete,
    setConfirmDelete,
    docState,
    markTarget,
    markPassage,
    back,
    derived,
    docMenu,
    open,
    turnFocusState,
    questionActions,
    approval,
    handoff,
    openDoc,
    ...actions,
    focus,
    card,
    pinned,
    topBar,
    goToStatus,
    activeTurnFocus,
  }
}
