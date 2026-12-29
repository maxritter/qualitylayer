import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AGENT_NAMES } from "../core/agents/ids.ts"
import type { Artifact } from "../core/artifact/format.ts"
import { agentName } from "../core/live/liveness.ts"
import { useTerminalLayout } from "./agent-window/layout.tsx"
import type { ArtifactWhere, TaskDetail } from "./api.ts"
import type { ArtifactFeedbackAddress } from "./artifact/feedback-api.ts"
import { artifactFileOfView, useTaskArtifacts } from "./artifact/TaskArtifact.tsx"
import { viewFile } from "./DocPathChip.tsx"
import {
  setDocumentFullSize,
  setDocumentRecord,
  setDocumentReturn,
  useDocumentFullSize,
  useDocumentReturn,
} from "./docs/mode.ts"
import { stepFileOf } from "./docs/StepFiles.tsx"
import { useViewportWidth } from "./hooks.ts"
import { stepView, viewedStep } from "./model.ts"
import { buildsNextLine } from "./outside.ts"
import { itemPreview } from "./question-preview.ts"
import {
  OUTLINE_MIN,
  outlineOf,
  useActiveSection,
  withAgentsEntry,
  withSectionShow,
} from "./reader/DocOutline.tsx"
import { readerDimmed } from "./reader/DocReader.tsx"
import { useOptionalRuns } from "./run-context.tsx"
import { buildRunForTask, startupRunFor, taskAgentRuns } from "./runs-api.ts"
import { stepDocumentOrPending } from "./step-page/document.ts"
import { planPreparation } from "./step-page/state-preparation.ts"
import { useSteadyStep } from "./step-page/steady.ts"
import { useTaskData } from "./task-view/useTaskData.ts"
import { isOutsideTask, useTaskSidebar } from "./task-view/useTaskSidebar.ts"
import type { TaskDocReaderState } from "./task-view-reader.tsx"
import { RAIL_FALLBACK, type TaskViewProps, VIEWS, viewOf } from "./task-view-types.ts"
import { useTurnTask } from "./turn/projection.ts"
import { turnLayoutFor } from "./turn/YourTurn.tsx"
import { useAnswers } from "./useAnswers.ts"

function isFileReaderView(opts: {
  isDoc: boolean
  fileInView: TaskDetail["files"][number] | undefined
  fullDocument: boolean
  at: string | undefined
  pageStep: ReturnType<typeof viewedStep>
  task: TaskDetail
  view: string
}): boolean {
  const { isDoc, fileInView, fullDocument, at, pageStep, task, view } = opts
  // The agents' file of a step is only read: no decision stands above it.
  if (isDoc && stepFileOf(view)?.whose === "agents") return true
  if (!isDoc || fileInView === undefined) return false
  if (fullDocument || at !== undefined || pageStep === null) return true
  return view !== stepView(task, pageStep)
}

export function useTaskDocReaderState(opts: {
  task: TaskDetail
  view: string
  isDoc: boolean
  fileReader: boolean
  contentMarkdown: string | undefined
  sectionsData: ReturnType<typeof useTaskData>["sections"]["data"]
}): TaskDocReaderState {
  const { task, view, isDoc, fileReader, contentMarkdown, sectionsData } = opts
  const markdown = isDoc ? contentMarkdown : undefined
  const cut = fileReader ? sectionsData?.sections : undefined
  const fileRole = isDoc ? task.files.find((file) => file.name === view)?.role : undefined
  const outline = useMemo(() => {
    const found = markdown !== undefined ? outlineOf(markdown) : []
    const entries = cut !== undefined ? withSectionShow(found, cut) : found
    return entries.length >= OUTLINE_MIN
      ? fileRole !== undefined
        ? withAgentsEntry(entries)
        : entries
      : []
  }, [markdown, cut, fileRole])
  const cutSections = fileReader ? sectionsData : null
  const dimmed = useMemo(() => readerDimmed(cutSections ?? null), [cutSections])
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const activeSection = useActiveSection(scroller, outline)
  const [jump, setJump] = useState<{ view: string; at: string; n: number } | null>(null)
  const jumpTo = (slug: string) => setJump((was) => ({ view, at: slug, n: (was?.n ?? 0) + 1 }))
  const jumpHere = jump !== null && jump.view === view ? jump : null
  return {
    markdown,
    fileRole,
    outline,
    dimmed,
    scroller,
    setScroller,
    activeSection,
    jumpTo,
    jumpHere,
  }
}

function useTaskViewIdentity(props: TaskViewProps) {
  const { task: serverTask, doc, at, api, onArtifactContext, railSize = RAIL_FALLBACK } = props
  const task = useTurnTask(serverTask)
  const terminalLayout = useTerminalLayout()
  const effectiveRailWidth = terminalLayout?.rightActive ? terminalLayout.width : railSize.width
  const windows = useOptionalRuns()
  const managedRun = windows?.runs.some((run) => buildRunForTask(run, task.id)) ?? false
  const hasTaskRun = windows ? taskAgentRuns(windows.runs, task.id).length > 0 : false
  const buildsNext = buildsNextLine(
    task.start,
    (agent) => (agent === "other" || agent === "" ? "your agent" : agentName(agent)),
    task.gate?.decided,
  )
  const outsideTask = isOutsideTask(task, hasTaskRun, buildsNext)
  const startupRun = windows ? startupRunFor(windows.runs, task.id) : undefined
  const startupAgent =
    startupRun === undefined || startupRun.agent === "other"
      ? "Your agent"
      : AGENT_NAMES[startupRun.agent]
  const view = viewOf(task, doc)
  const turnLayoutReady = turnLayoutFor(view, api, task.id)
  const artifactFile = artifactFileOfView(view)
  const bindArtifactContext = useCallback(
    (address: ArtifactFeedbackAddress, title: string) => onArtifactContext?.(address, title),
    [onArtifactContext],
  )
  const isDoc = !VIEWS.has(view) && artifactFile === null
  const fileInView = viewFile(task, view)
  const fullDocument = useDocumentFullSize()
  const pageStep = viewedStep(view)
  const fileReader = isFileReaderView({
    isDoc,
    fileInView,
    fullDocument,
    at,
    pageStep,
    task,
    view,
  })
  const readsPlanReview = view === "reviews/plan.md"
  const readsFile = fileReader || readsPlanReview
  const stepDoc =
    pageStep !== null && view === stepView(task, pageStep) && !fileReader
      ? stepDocumentOrPending(task, pageStep)
      : null
  return {
    task,
    terminalLayout,
    effectiveRailWidth,
    windows,
    managedRun,
    buildsNext,
    outsideTask,
    startupRun,
    startupAgent,
    view,
    turnLayoutReady,
    artifactFile,
    bindArtifactContext,
    isDoc,
    fileInView,
    fullDocument,
    fileReader,
    readsPlanReview,
    readsFile,
    stepDoc,
  }
}

function openTaskArtifactRoute(opts: {
  where: ArtifactWhere
  artifact: Pick<Artifact, "file">
  section?: string
  compact: boolean
  taskId: string
  onRail: (open: boolean) => void
  go: TaskViewProps["go"]
}) {
  const { where, artifact, section, compact, taskId, onRail, go } = opts
  if (compact) onRail(false)
  if (where.scope === "task") {
    go({ view: "task", id: taskId, doc: artifact.file, ...(section ? { at: section } : {}) })
    return
  }
  go({
    view: "artifact",
    project: where.id,
    file: artifact.file,
    ...(section ? { at: section } : {}),
  })
}

function useTaskLifecycleRefs(taskId: string, view: string, fullDocument: boolean) {
  const foreground = useRef({ task: taskId, view, reader: fullDocument })
  if (
    foreground.current.task !== taskId ||
    foreground.current.view !== view ||
    foreground.current.reader !== fullDocument
  )
    foreground.current = { task: taskId, view, reader: fullDocument }
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  return { foreground, mounted }
}

export function useTaskViewModeAndData(props: TaskViewProps) {
  const {
    version,
    activity,
    artifacts: artifactEvents = 0,
    theme,
    api,
    go,
    reload,
    onVisibleTask,
    railOpen,
    onRail,
    fullScreen = false,
  } = props
  const id = useTaskViewIdentity(props)
  const { foreground, mounted } = useTaskLifecycleRefs(id.task.id, id.view, id.fullDocument)
  const compact = useViewportWidth() <= 820
  const { answers, answer, flush, clear } = useAnswers(api, id.task, reload)
  const visibleTask = useMemo(
    () => itemPreview(id.task, answers, id.turnLayoutReady),
    [id.task, answers, id.turnLayoutReady],
  )
  useEffect(() => {
    onVisibleTask?.(visibleTask)
  }, [visibleTask, onVisibleTask])
  const readingFrom = useDocumentReturn()
  // biome-ignore lint/correctness/useExhaustiveDependencies: a different task releases the previous task's local reading state
  useEffect(
    () => () => {
      setDocumentFullSize(false)
      setDocumentRecord(null)
      setDocumentReturn(null)
    },
    [id.task.id],
  )
  const backToStage = useCallback(() => {
    setDocumentFullSize(false)
    setDocumentReturn(null)
    if (readingFrom?.taskId === id.task.id)
      go({ view: "task", id: id.task.id, doc: readingFrom.view })
  }, [readingFrom, id.task.id, go])
  const artifactFrom = useRef<string | null>(null)
  const artifactReturnFull = useRef(false)
  const artifactReturnReading = useRef(readingFrom)
  if (id.artifactFile === null) artifactFrom.current = id.view
  const sidebarState = useTaskSidebar({
    task: id.task,
    outsideTask: id.outsideTask,
    compact,
    railOpen,
    onRail,
    artifactFile: id.artifactFile,
    fullScreen,
    readingFrom,
    backToStage,
  })
  const slow = activity ?? version
  const data = useTaskData({
    api,
    task: id.task,
    view: id.view,
    isDoc: id.isDoc,
    fileInView: id.fileInView,
    stepDoc: id.stepDoc,
    fileReader: id.fileReader,
    version,
    slow,
  })
  const stepFile = id.stepDoc
    ? (id.task.pages ?? []).find((page) => page.step === id.stepDoc?.step)
    : undefined
  const steady = useSteadyStep(
    `${id.task.id}:${id.stepDoc?.step ?? viewedStep(id.view) ?? ""}:${id.fileReader ? `reader:${id.view}` : "page"}`,
    id.stepDoc,
    data.sections.data,
    id.stepDoc !== null &&
      (stepFile?.problems.length ?? 0) === 0 &&
      planPreparation(id.task, id.stepDoc) === undefined,
  )
  const openArtifact = (where: ArtifactWhere, artifact: Pick<Artifact, "file">, section?: string) =>
    openTaskArtifactRoute({
      where,
      artifact,
      section,
      compact,
      taskId: id.task.id,
      onRail,
      go,
    })
  const artifacts = useTaskArtifacts(
    api,
    id.task,
    slow + artifactEvents,
    openArtifact,
    theme === "dark" ? "dark" : "light",
  )
  return {
    ...id,
    foreground,
    mounted,
    compact,
    answers,
    answer,
    flush,
    clear,
    visibleTask,
    readingFrom,
    artifactFrom,
    artifactReturnFull,
    artifactReturnReading,
    sidebarState,
    slow,
    ...data,
    steady,
    openArtifact,
    artifacts,
  }
}
