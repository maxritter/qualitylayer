import {
  createContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { sharedValue } from "./hooks.ts"
import { StreamBatcher } from "./hooks-stream-batcher.ts"

export type EventTopic =
  | "files"
  | "live"
  | "slow"
  | "update"
  | "artifacts"
  | "home"
  | "runs"
  | "factories"
  | "turns"
  | "memory"
  | "usage"
  | "machines"
  | "automations"
  | "licence"
export type EventCounts = Record<EventTopic, number>

const NO_EVENTS: EventCounts = {
  files: 0,
  live: 0,
  slow: 0,
  update: 0,
  artifacts: 0,
  home: 0,
  runs: 0,
  factories: 0,
  turns: 0,
  memory: 0,
  usage: 0,
  machines: 0,
  automations: 0,
  licence: 0,
}
const ALL_TOPICS = Object.keys(NO_EVENTS) as EventTopic[]

const STATIC_TOPIC_MAP: Record<string, EventTopic[]> = {
  "usage-changed": ["usage"],
  "machines-changed": ["machines"],
  "automations-changed": ["automations"],
  "memory-changed": ["memory"],
  "run-changed": ["runs"],
  "factory-draft-changed": ["factories"],
  "turn-recorded": ["turns"],
  "session-heartbeat": ["files"],
  "gate-opened": ["files"],
  "update-changed": ["update"],
  "licence-changed": ["licence"],
  "artifact-changed": ["artifacts"],
}

/** The counters one server event moves; an event the page does not know moves them all. */
export function topicsOf(type: string, path = ""): EventTopic[] {
  if (type === "task-changed")
    return /(?:^|[\\/])(?:project|config)\.json$/.test(path) ? ["files", "home"] : ["files"]
  if (type === "live-changed")
    return /[\\/](?:approvals|pickers)[\\/]/.test(path) ? ["live", "runs"] : ["live"]
  // The page of a stop belongs to the task: which version is there now is part of what the task says.
  if (type === "artifact-changed" && /[\\/]artifacts[\\/]page-/.test(path))
    return ["artifacts", "files"]
  const fixed = STATIC_TOPIC_MAP[type]
  return fixed ? [...fixed] : [...ALL_TOPICS]
}

let pageServerVersion: string | null = null

export function serverReplaced(version: unknown, reset = false): boolean {
  if (reset) pageServerVersion = null
  if (typeof version !== "string" || version === "") return false
  if (pageServerVersion === null) {
    pageServerVersion = version
    return false
  }
  return version !== pageServerVersion
}

export const SLOW_EVENT_MS = 3_000

export function eventAffectsTask(id: string | null | undefined, path: string): boolean {
  if (!id || !path) return true
  const slug = id.split("~")[1]
  const found = /\/(?:tasks|plans)\/([^/]+)/.exec(path.replaceAll("\\", "/"))
  return !slug || !found || found[1] === slug
}

const eventCounts = sharedValue<EventCounts>(NO_EVENTS)

export function subscribeEventCount(topic: EventTopic, changed: () => void): () => void {
  let previous = eventCounts.get()[topic]
  return eventCounts.subscribe(() => {
    const current = eventCounts.get()[topic]
    if (current === previous) return
    previous = current
    changed()
  })
}

export const useEventCount = (topic: EventTopic): number =>
  useSyncExternalStore(eventCounts.subscribe, () => eventCounts.get()[topic])

export type OutsideConversationInterest = { task: string; session: string }
export const OutsideConversationInterestContext = createContext<{
  interest: OutsideConversationInterest | null
  register(interest: OutsideConversationInterest): () => void
} | null>(null)

function connectEventStream(opts: {
  url: string
  outside?: OutsideConversationInterest | null
  bumpAll: (topics: EventTopic[]) => void
  bumpTask: (topics: EventTopic[]) => void
  setDisconnected: (value: boolean) => void
  setNoticeVersion: React.Dispatch<React.SetStateAction<number>>
  taskRef: React.RefObject<string | null | undefined>
}): () => void {
  const address = new URL(opts.url, window.location.href)
  address.protocol = address.protocol === "https:" ? "wss:" : "ws:"
  let source: WebSocket | null = null
  let outsideVisible = document.visibilityState !== "hidden"
  let stopped = false
  let retry = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  const batcher = new StreamBatcher(opts)

  const disconnect = () => {
    if (!source) return
    source.onopen = null
    source.onerror = null
    source.onmessage = null
    source.onclose = null
    source.close()
    source = null
  }

  const connect = () => {
    if (stopped) return
    const target = new URL(address)
    if (opts.outside && outsideVisible) {
      target.searchParams.set("outsideTask", opts.outside.task)
      target.searchParams.set("expectedSession", opts.outside.session)
    }
    source = new WebSocket(target.href)
    source.onopen = () => {
      retry = 0
      opts.setDisconnected(false)
    }
    source.onerror = () => opts.setDisconnected(true)
    source.onmessage = batcher.onMessage
    source.onclose = () => {
      if (stopped) return
      opts.setDisconnected(true)
      retryTimer = setTimeout(
        () => {
          retryTimer = undefined
          connect()
        },
        Math.min(30_000, 1000 * 2 ** Math.min(retry++, 5)),
      )
    }
  }

  const visible = () => {
    const nextVisible = document.visibilityState !== "hidden"
    if (opts.outside && nextVisible !== outsideVisible) {
      outsideVisible = nextVisible
      clearTimeout(retryTimer)
      retryTimer = undefined
      disconnect()
      connect()
    }
    if (document.visibilityState !== "hidden" && retryTimer !== undefined) {
      clearTimeout(retryTimer)
      retryTimer = undefined
      connect()
    }
    batcher.flushVisible()
  }

  document.addEventListener("visibilitychange", visible)
  connect()
  return () => {
    stopped = true
    batcher.clear()
    clearTimeout(retryTimer)
    document.removeEventListener("visibilitychange", visible)
    disconnect()
  }
}

export function useEventStream(
  url = "/stream",
  enabled = true,
  taskId?: string | null,
  outside?: OutsideConversationInterest | null,
): EventCounts & {
  taskFiles: number
  taskLive: number
  taskSlow: number
  noticeVersion: number
  disconnected: boolean
  bump: (topic: EventTopic) => void
} {
  const [counts, setCounts] = useState<EventCounts>(NO_EVENTS)
  const [disconnected, setDisconnected] = useState(false)
  const [noticeVersion, setNoticeVersion] = useState(0)
  const latest = useRef(counts)
  const task = useRef(taskId)
  task.current = taskId
  const [taskCounts, setTaskCounts] = useState({ taskFiles: 0, taskLive: 0, taskSlow: 0 })
  const bumpTask = useCallback(
    (topics: EventTopic[]) =>
      setTaskCounts((before) => ({
        taskFiles: before.taskFiles + Number(topics.includes("files")),
        taskLive: before.taskLive + Number(topics.includes("live")),
        taskSlow: before.taskSlow + Number(topics.includes("slow")),
      })),
    [],
  )
  const bumpAll = useCallback((topics: EventTopic[]) => {
    const next = { ...latest.current }
    for (const topic of topics) next[topic] += 1
    latest.current = next
    setCounts(next)
    eventCounts.set(next)
  }, [])
  const bump = useCallback(
    (topic: EventTopic) => {
      bumpAll([topic])
      bumpTask([topic])
    },
    [bumpAll, bumpTask],
  )
  useEffect(() => {
    if (!enabled || typeof WebSocket === "undefined") return
    return connectEventStream({
      url,
      outside,
      bumpAll,
      bumpTask,
      setDisconnected,
      setNoticeVersion,
      taskRef: task,
    })
  }, [url, enabled, bumpAll, bumpTask, outside])
  return { ...counts, ...taskCounts, noticeVersion, disconnected: enabled && disconnected, bump }
}
