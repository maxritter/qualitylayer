import { useCallback, useContext, useEffect, useRef, useState } from "react"
import { useTerminalLayout } from "./agent-window/layout.tsx"
import type { TaskAgentControls } from "./agent-window/task-controls.ts"
import { type Api, ApiError, api as defaultApi } from "./api.ts"
import { useAppQueries } from "./app-data.ts"
import { NEEDS, useAppLayout } from "./app-layout.ts"
import { useAppTheme, useLiveNotifications, useNotifications } from "./app-notifications.ts"
import {
  isAppFirstRun,
  shouldLoadSubagents,
  useNewTaskControls,
  useTaskImplementFollow,
} from "./app-workspace.ts"
import { hasLiveTaskRun } from "./chat/use-chat-archive.ts"
import {
  OutsideConversationInterestContext,
  type Route,
  useEventStream,
  useQuery,
  useRoute,
} from "./hooks.ts"
import { useFeedKnownModels } from "./known-models.ts"
import { setNoticeSound } from "./live-notify.ts"
import type { Need } from "./model.ts"
import { viewedFactoryStage } from "./model-tabs-factory.ts"
import { useMotion } from "./motion.ts"
import { PREF, stored, usePref } from "./prefs.ts"
import type { AgentLaunchValue } from "./run/AgentLaunchFields.tsx"
import { attachedAgent } from "./run/attached-agent.ts"
import { type RunWindow, useOptionalRuns } from "./run-context.tsx"
import { buildRunsVersion, runTaskId } from "./runs-api.ts"
import type { LookApi } from "./sidebar/look-api.ts"
import { useUiFont } from "./text-look.ts"
import { useTourEnding } from "./tour/ending.ts"

function useAppAppearanceAndEffects(opts: {
  api: Api
  route: Route
  go: (next: Route) => void
  restored: boolean
  firstRun: boolean
  newTask: boolean
  q: ReturnType<typeof useAppQueries>
}) {
  const { api, route, go, restored, firstRun, newTask, q } = opts
  const wantsAgents = shouldLoadSubagents(route.view, newTask, firstRun)
  const subagents = useQuery(async () => {
    if (!wantsAgents) return null
    const agents = await api.subagents()
    if (agents.some((entry) => entry.agent === "pi" && entry.listed !== undefined))
      q.config.reload()
    return agents
  }, [wantsAgents])
  const saveSetting = q.textSize.save
  const changeConfig = async (patch: unknown) => {
    await saveSetting(patch)
  }
  const { theme, toggleTheme } = useAppTheme(q.config.data?.theme, changeConfig)
  useMotion(q.config.data?.animations ?? stored(PREF.animations, "system"))
  useUiFont(q.config.data?.uiFont ?? stored(PREF.font, "geist"))
  useEffect(() => {
    if (
      restored &&
      route.view === "task" &&
      q.open.error instanceof ApiError &&
      q.open.error.status === 404
    )
      go({ view: "home" })
  }, [restored, route, q.open.error, go])
  const noticeSound = q.config.data?.notifications.sound ?? true
  useEffect(() => setNoticeSound(noticeSound), [noticeSound])
  useNotifications(q.tasks.data !== null ? q.allTasks : null, q.config.data)
  useFeedKnownModels(subagents.data, q.config.data, changeConfig)
  useTaskImplementFollow(q.open.data, route, go)
  return { subagents, saveSetting, changeConfig, theme, toggleTheme }
}

/** The person did not start the task's agent here, or nobody knows yet: the sidebar stays shut. */
function worksElsewhere(
  id: string,
  task: ReturnType<typeof useAppQueries>["open"]["data"],
  runs: readonly RunWindow[],
): boolean {
  const own = runs.filter((run) => runTaskId(run) === id)
  // `qualitylayer task start --plan` began it, from a terminal or another agent.
  if (own.some((run) => run.idempotencyKey.startsWith("task-start:"))) return true
  if (hasLiveTaskRun(own, id)) return false
  if (task?.id !== id || task.outside) return true
  const agent = attachedAgent(task, Date.now())
  if (agent && !agent.stopped) return true
  return Boolean(task.session?.agent ?? agent) && own.length === 0
}

export function useAppPageController(opts: { api: Api; look?: LookApi; events: boolean }) {
  const { api, look, events } = opts
  const runs = useOptionalRuns()
  const buildVersion = buildRunsVersion(runs?.runs ?? [])
  const terminalLayout = useTerminalLayout()
  const [route, go, restored] = useRoute()
  const outsideStream = useContext(OutsideConversationInterestContext)
  const outsideInterest =
    route.view === "task" && outsideStream?.interest?.task === route.id
      ? outsideStream.interest
      : null
  const streamed = useEventStream(
    "/stream",
    events,
    route.view === "task" ? route.id : null,
    outsideInterest,
  )
  useEffect(() => {
    const again = () => {
      streamed.bump("home")
      streamed.bump("files")
    }
    window.addEventListener("focus", again)
    return () => window.removeEventListener("focus", again)
  }, [streamed.bump])
  const [project, setProject] = usePref<string>(PREF.project, "")
  const [agent, setAgent] = usePref<string>(PREF.agent, "")
  const [need, setNeed] = usePref<Need>(PREF.need, "", NEEDS)
  const filter = { need, agent, project }
  const setFilter = (patch: Partial<typeof filter>) => {
    if (patch.need !== undefined) setNeed(patch.need)
    if (patch.agent !== undefined) setAgent(patch.agent)
    if (patch.project !== undefined) setProject(patch.project)
  }
  const q = useAppQueries({ api, look, route, events, buildVersion, streamed })
  const usageClock = useLiveNotifications(
    q.tasks.data !== null ? q.allTasks : null,
    q.config.data,
    route.view === "task" ? q.currentTurn : null,
    route.view === "task" ? route.id : null,
    q.liveShellNotifications,
  )
  const externalAgentTask =
    api === defaultApi &&
    route.view === "task" &&
    worksElsewhere(route.id, q.open.data, runs?.runs ?? [])
  const layout = useAppLayout({
    route,
    config: q.config.data,
    openTaskStage: q.open.data
      ? (viewedFactoryStage(q.open.data, { doc: null }) ?? q.open.data.stage)
      : null,
    firstRead: q.firstRead,
    usageClock,
    isDefaultApi: api === defaultApi,
    externalAgentTask,
  })
  const nt = useNewTaskControls({ compact: layout.compact, nav: layout.nav, setNav: layout.setNav })
  const firstRun = isAppFirstRun(route.view, q.tasks.data, q.allTasks.length, q.config.data)
  useTourEnding(route.view === "home" && q.tasks.data !== null)
  const appearance = useAppAppearanceAndEffects({
    api,
    route,
    go,
    restored,
    firstRun,
    newTask: nt.newTask,
    q,
  })
  return {
    runs,
    terminalLayout,
    route,
    go,
    restored,
    streamed,
    project,
    agent,
    need,
    setNeed,
    filter,
    setFilter,
    q,
    layout,
    nt,
    firstRun,
    ...appearance,
  }
}

export function useAppTaskSessionBindings(route: Route, openId: string | null) {
  const [taskLaunchChoices, setTaskLaunchChoices] = useState<Record<string, AgentLaunchValue>>({})
  const rememberTaskLaunch = (id: string, choice: AgentLaunchValue) =>
    setTaskLaunchChoices((before) =>
      Object.fromEntries(Object.entries({ ...before, [id]: choice }).slice(-128)),
    )
  const [agentSwitch, setAgentSwitch] = useState<{ task: string; previous: RunWindow }>()
  useEffect(
    () => setAgentSwitch((before) => (before?.task === openId ? before : undefined)),
    [openId],
  )
  const [planControls, setPlanControls] = useState<{
    task: string | null
    controls: TaskAgentControls | undefined
  }>()
  const bindPlanControls = useCallback(
    (controls: TaskAgentControls | undefined) => setPlanControls({ task: openId, controls }),
    [openId],
  )
  const archiveSequence = useRef(0)
  const [chatArchive, setChatArchive] = useState<{ task: string; request: number } | null>(null)
  useEffect(() => {
    setChatArchive((current) =>
      route.view === "task" && route.id === current?.task ? current : null,
    )
  }, [route])
  const consumeChatArchive = useCallback((request: number) => {
    setChatArchive((current) => (current?.request === request ? null : current))
  }, [])
  const requestChatArchive = (taskId: string) =>
    setChatArchive({ task: taskId, request: ++archiveSequence.current })
  return {
    taskLaunchChoices,
    rememberTaskLaunch,
    agentSwitch,
    setAgentSwitch,
    planControls,
    bindPlanControls,
    chatArchive,
    consumeChatArchive,
    requestChatArchive,
  }
}
