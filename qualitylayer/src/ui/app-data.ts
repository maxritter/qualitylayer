import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import type { AnsweredQuestion } from "../core/task/question.ts"
import type { Notification as ShellNotification } from "../interaction/contracts.ts"
import {
  type Api,
  api as defaultApi,
  type Identity,
  interactionApi,
  type Licence,
  type TaskDetail,
  type TaskSummary,
} from "./api.ts"
import { useAppLooks } from "./app-looks.ts"
import { useArtifactsOverview } from "./artifacts/useArtifacts.ts"
import { BoundedCache } from "./bounded-cache.ts"
import { useHomeQuestions } from "./HomeQuestion.tsx"
import { type Route, useNow, useQuery } from "./hooks.ts"
import { questionPreview } from "./question-preview.ts"
import type { LookApi } from "./sidebar/look-api.ts"
import {
  dispositionTasks,
  originalTaskApi,
  taskDispositionScope,
  useTaskDispositions,
} from "./task-disposition.ts"
import { useTextSize } from "./text-look.ts"
import { useTurnDetail, useTurnTasks } from "./turn/projection.ts"

function useOpenTaskQuery(opts: {
  api: Api
  openId: string | null
  taskFiles: number
  taskLive: number
  buildVersion: string
  waitForInitial: boolean
  questionAnswers: Record<string, AnsweredQuestion>
  dispositions: ReturnType<typeof useTaskDispositions>
}) {
  const {
    api,
    openId,
    taskFiles,
    taskLive,
    buildVersion,
    waitForInitial,
    questionAnswers,
    dispositions,
  } = opts
  const liveRead = useNow(openId !== null, 30_000)
  const fetched = useQuery(
    (signal) => (openId !== null ? api.task(openId, signal) : Promise.resolve(null)),
    [openId, taskFiles, taskLive, liveRead, buildVersion],
    waitForInitial,
  )
  const seenTasks = useRef(new BoundedCache<TaskDetail>(8, 8 * 1024 * 1024))
  if (fetched.data != null) seenTasks.current.set(fetched.data.id, fetched.data)
  const readTask = useMemo(
    () =>
      fetched.data?.id === openId
        ? questionPreview(fetched.data, questionAnswers[openId ?? ""])
        : openId !== null
          ? (seenTasks.current.get(openId) ?? null)
          : null,
    [fetched.data, openId, questionAnswers],
  )
  const shown = useMemo(
    () => (readTask === null ? null : (dispositionTasks([readTask], dispositions)[0] ?? null)),
    [readTask, dispositions],
  )
  return { ...fetched, data: shown }
}

function useMissingProjectsReload(
  projectsData: { id: string }[] | null,
  tasksData: TaskSummary[] | null,
  reloadProjects: () => void,
) {
  const known = new Set((projectsData ?? []).map((p) => p.id))
  const missing =
    projectsData === null
      ? ""
      : [...new Set((tasksData ?? []).map((t) => t.project).filter((id) => !known.has(id)))]
          .sort((a, b) => a.localeCompare(b))
          .join("|")
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a changed set of missing projects asks again
  useEffect(() => {
    if (missing !== "") reloadProjects()
  }, [missing])
}

function usePreviewedTasks(opts: {
  tasksData: TaskSummary[] | null
  shown: TaskDetail | null
  openId: string | null
  questionAnswers: Record<string, AnsweredQuestion>
  visibleTask: TaskDetail | null
  dispositions: ReturnType<typeof useTaskDispositions>
}) {
  const { tasksData, shown, openId, questionAnswers, visibleTask, dispositions } = opts
  const previewed = useMemo(() => {
    const catalog = tasksData ?? []
    const current = shown?.id === openId ? shown : null
    const knownTasks =
      current && !catalog.some((task) => task.id === current.id) ? [...catalog, current] : catalog
    return knownTasks.map((t) => {
      const currentTask = questionPreview(t, questionAnswers[t.id])
      return visibleTask?.id === t.id && openId === t.id
        ? {
            ...currentTask,
            openItems: visibleTask.openItems,
            questionsOpen: visibleTask.questionsOpen,
            needs: visibleTask.needs,
          }
        : currentTask
    })
  }, [tasksData, questionAnswers, visibleTask, openId, shown])
  const disposedTasks = useMemo(
    () => dispositionTasks(previewed, dispositions),
    [previewed, dispositions],
  )
  return useTurnTasks(disposedTasks)
}

function useConfigAndNotifications(
  api: Api,
  productionApi: boolean,
  homeEvent: number,
  notificationVersion: number,
) {
  const config = useQuery(() => api.config(), [homeEvent])
  const persistSetting = async (patch: unknown): Promise<string | null> => {
    try {
      await api.putConfig(patch)
      config.reload()
      return null
    } catch (cause) {
      const said = cause instanceof Error ? cause.message : "Could not save settings"
      toast.error(`${said}. Try saving again.`)
      return said
    }
  }
  const textSize = useTextSize(
    config.data?.textSize,
    !config.loading && config.error === null,
    (patch) => persistSetting(patch),
  )
  const shellNotifications = useQuery(
    async () => ({
      version: notificationVersion,
      notifications: productionApi
        ? (await interactionApi.shell<{ notifications: ShellNotification[] }>("notifications"))
            .notifications
        : undefined,
    }),
    [api, notificationVersion],
  )
  const liveShellNotifications = productionApi
    ? shellNotifications.data?.version === notificationVersion
      ? (shellNotifications.data.notifications ?? [])
      : null
    : undefined
  return { config, persistSetting, textSize, liveShellNotifications }
}

export function useAppQueries(opts: {
  api: Api
  look: LookApi | undefined
  route: Route
  events: boolean
  buildVersion: string
  streamed: {
    files: number
    live: number
    slow: number
    home: number
    artifacts: number
    licence: number
    taskFiles: number
    taskLive: number
    noticeVersion: number
    disconnected: boolean
  }
}) {
  const { api, look, route, events, buildVersion, streamed } = opts
  const dispositions = useTaskDispositions(taskDispositionScope(api).store)
  const productionApi = originalTaskApi(api) === defaultApi
  const tasks = useQuery(
    () => api.tasks(),
    [streamed.files, streamed.live, buildVersion, streamed.noticeVersion],
  )
  const homeQuestions = useHomeQuestions(api, streamed.slow)
  const artifactsVersion = streamed.artifacts + streamed.slow
  const artifactsOverview = useArtifactsOverview(
    api,
    route.view === "artifacts" || route.view === "artifact",
    artifactsVersion,
    route.view === "artifacts",
  )
  const [questionAnswers, setQuestionAnswers] = useState<Record<string, AnsweredQuestion>>({})
  const [visibleTask, setVisibleTask] = useState<TaskDetail | null>(null)
  const showVisibleTask = useCallback((next: TaskDetail) => {
    setVisibleTask((previous) =>
      previous?.id === next.id &&
      previous.openItems === next.openItems &&
      previous.questionsOpen === next.questionsOpen &&
      JSON.stringify(previous.needs) === JSON.stringify(next.needs)
        ? previous
        : next,
    )
  }, [])
  const previewAnswer = (id: string, answer: AnsweredQuestion | null) =>
    setQuestionAnswers((was) => {
      if (answer !== null) return { ...was, [id]: answer }
      const next = { ...was }
      delete next[id]
      return next
    })
  const projects = useQuery(() => api.projects(), [streamed.home])
  const { config, persistSetting, textSize, liveShellNotifications } = useConfigAndNotifications(
    api,
    productionApi,
    streamed.home,
    streamed.slow + streamed.noticeVersion,
  )
  const lookState = useAppLooks(api, look, streamed.home, streamed.slow)
  useMissingProjectsReload(projects.data, tasks.data, projects.reload)
  const openId = route.view === "task" ? route.id : null
  const open = useOpenTaskQuery({
    api,
    openId,
    taskFiles: streamed.taskFiles,
    taskLive: streamed.taskLive,
    buildVersion,
    waitForInitial:
      events && typeof WebSocket !== "undefined" && streamed.files === 0 && !streamed.disconnected,
    questionAnswers,
    dispositions,
  })
  const allTasks = usePreviewedTasks({
    tasksData: tasks.data,
    shown: open.data,
    openId,
    questionAnswers,
    visibleTask,
    dispositions,
  })
  const currentTurn = useTurnDetail(open.data)
  const reloadTask = useCallback(() => {
    open.reload()
    tasks.reload()
  }, [open.reload, tasks.reload])
  const identity = useQuery<Identity | null>(
    () => api.identity().catch(() => null),
    [route.view, config.data?.profile.name],
  )
  const licence = useQuery<Licence | null>(
    () =>
      Promise.resolve()
        .then(() => api.licence())
        .catch(() => null),
    [route.view, streamed.licence],
  )
  const firstRead =
    (tasks.data === null && tasks.error === null) ||
    (projects.data === null && projects.error === null)
  return {
    productionApi,
    tasks,
    homeQuestions,
    artifactsVersion,
    artifactsOverview,
    showVisibleTask,
    previewAnswer,
    projects,
    config,
    persistSetting,
    textSize,
    ...lookState,
    liveShellNotifications,
    openId,
    open,
    allTasks,
    currentTurn,
    reloadTask,
    identity,
    licence,
    firstRead,
  }
}
