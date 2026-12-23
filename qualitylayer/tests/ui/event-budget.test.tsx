// An agent at work writes files many times a second and shows a sign of life every few seconds.
// Each server event moves only the counters of what it can change, so the open page reads the
// endpoints that event can change and leaves the rest alone.

import { afterAll, afterEach, beforeEach, expect, jest, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { SLOW_EVENT_MS, topicsOf, useEventStream } = await import("../../src/ui/hooks.ts")
const { createRunAdapter } = await import("../../src/ui/runs-api.ts")

import type { MemoryApi, MemoryOverview } from "../../src/memory-contracts.ts"
import type { Api } from "../../src/ui/api.ts"

/** The page's event stream, fed by the test. */
class TestStream {
  static last: TestStream | null = null
  static instances: TestStream[] = []
  closed = false
  onopen: ((event: Event) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  constructor(readonly url: string) {
    TestStream.last = this
    TestStream.instances.push(this)
  }
  close() {
    this.closed = true
  }
  static send(type: string, path?: string) {
    TestStream.last?.onmessage?.(
      new MessageEvent("message", {
        data: JSON.stringify({ type, ...(path !== undefined ? { path } : {}) }),
      }),
    )
  }
}

const original = globalThis.WebSocket
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, "", "/")
  TestStream.last = null
  TestStream.instances = []
  globalThis.WebSocket = TestStream as unknown as typeof WebSocket
})
afterEach(() => {
  globalThis.WebSocket = original
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

function countingApi(project = "proj") {
  const calls = { tasks: 0, projects: 0, config: 0, update: 0, homeQuestions: 0 }
  const api = {
    tasks: async () => {
      calls.tasks++
      return [summary({ project })]
    },
    projects: async () => {
      calls.projects++
      return [
        { id: "proj", name: "fixture", paths: ["/repo"], lastSeen: 1 },
        ...(calls.projects > 1 && project !== "proj"
          ? [{ id: project, name: "later", paths: ["/other"], lastSeen: 2 }]
          : []),
      ]
    },
    config: async () => {
      calls.config++
      return { ...DEFAULT_CONFIG }
    },
    update: async () => {
      calls.update++
      return { state: "idle", available: null, checkedAt: 0 }
    },
    homeQuestions: async () => {
      calls.homeQuestions++
      return []
    },
    identity: async () => null,
    team: async () => ({ state: "off" }),
    teamTasks: async () => [],
    teamAsks: async () => null,
    teamGroups: async () => ({ groups: [], mine: [] }),
    projectArtifacts: async () => ({ artifacts: [], comments: [] }),
    subagents: async () => [],
    links: async () => [],
    find: async () => [],
  } as unknown as Api
  return { api, calls }
}

const started = async (api: Api) => {
  rtl.render(<App api={api} />)
  await rtl.waitFor(() => expect(TestStream.last).not.toBeNull())
  await Bun.sleep(80)
}
/** The reads settle after an event: React runs them in the next tasks. */
const quiet = () => Bun.sleep(80)

test("the events name what they can change", () => {
  expect(topicsOf("live-changed")).toEqual(["live"])
  expect(topicsOf("update-changed")).toEqual(["update"])
  expect(topicsOf("licence-changed")).toEqual(["licence"])
  expect(topicsOf("artifact-changed")).toEqual(["artifacts"])
  // A redrawn page of a stop is news of its task as well, on Windows paths too.
  expect(topicsOf("artifact-changed", "/r/docs/plans/t/artifacts/page-plan.html")).toEqual([
    "artifacts",
    "files",
  ])
  expect(topicsOf("artifact-changed", "C:\\t\\artifacts\\page-plan\\index.html")).toContain("files")
  expect(topicsOf("run-changed")).toEqual(["runs"])
  expect(topicsOf("factory-draft-changed")).toEqual(["factories"])
  expect(topicsOf("turn-recorded")).toEqual(["turns"])
  expect(topicsOf("memory-changed")).toEqual(["memory"])
  expect(topicsOf("usage-changed")).toEqual(["usage"])
  expect(topicsOf("task-changed", "/home/projects/p/tasks/t/03-plan.md")).toEqual(["files"])
  // A project's own file moves what the machine keeps outside any task.
  expect(topicsOf("task-changed", "/home/projects/p/project.json")).toEqual(["files", "home"])
  expect(topicsOf("task-changed", "C:\\home\\projects\\p\\project.json")).toEqual(["files", "home"])
  expect(topicsOf("gate-opened")).toEqual(["files"])
  // A reconnect may have missed anything, and an event this page does not know may change anything.
  expect(topicsOf("automations-changed")).toEqual(["automations"])
  expect([...topicsOf("hello")].sort()).toEqual([
    "artifacts",
    "automations",
    "factories",
    "files",
    "home",
    "licence",
    "live",
    "machines",
    "memory",
    "runs",
    "slow",
    "turns",
    "update",
    "usage",
  ])
  expect(topicsOf("something-new").length).toBe(14)
})

test("callback queue events refresh the run subscriber without terminal output or a run record write", async () => {
  function Observer() {
    useEventStream()
    return null
  }
  const changed = jest.fn()
  const unsubscribe = createRunAdapter().subscribe?.(changed)
  try {
    rtl.render(<Observer />)
    await rtl.waitFor(() => expect(TestStream.last).not.toBeNull())
    TestStream.send("live-changed", "/home/approvals/claude-code-session/pending/ask.json")
    await rtl.waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
    TestStream.send("live-changed", "/home/approvals/claude-code-session/decisions/ask.json")
    await rtl.waitFor(() => expect(changed).toHaveBeenCalledTimes(2))
    TestStream.send("live-changed", "/home/projects/p/tasks/t/live/session/hook.json")
    await quiet()
    expect(changed).toHaveBeenCalledTimes(2)
  } finally {
    unsubscribe?.()
  }
})

test("a memory event refreshes Home's count without task, project, config or update reads", async () => {
  const { api, calls } = countingApi()
  let total = 1
  const overview = jest.fn(
    async () => ({ total, enabled: true, available: true }) as MemoryOverview,
  )
  const withMemory = { ...api, memory: { overview } as unknown as MemoryApi }
  await started(withMemory)
  // The chip shows the count; its accessible name and tooltip say what it counts.
  await rtl.waitFor(() =>
    expect(document.querySelector('[aria-label="1 saved lesson"]')).toBeTruthy(),
  )
  const before = { ...calls }
  const read = overview.mock.calls.length
  total = 2
  rtl.act(() => TestStream.send("memory-changed", "/home/memory/catalog.sqlite"))
  await rtl.waitFor(() =>
    expect(document.querySelector('[aria-label="2 saved lessons"]')).toBeTruthy(),
  )
  expect(overview.mock.calls.length).toBe(read + 1)
  expect(calls).toEqual(before)
})

test("a key activated elsewhere takes the licence card away and reads nothing else", async () => {
  const { api, calls } = countingApi()
  let state = "trial_expired"
  await started({ ...api, licence: async () => ({ state }) } as Api)
  await rtl.waitFor(() => expect(document.querySelector('[data-testid="blocked"]')).toBeTruthy())
  const before = { ...calls }
  state = "active"
  rtl.act(() => TestStream.send("licence-changed"))
  await rtl.waitFor(() => expect(document.querySelector('[data-testid="blocked"]')).toBeNull())
  expect(calls).toEqual(before)
})

test("run lifecycle events never read documents, projects, config or updates", async () => {
  const { api, calls } = countingApi()
  const { createRunAdapter } = await import("../../src/ui/runs-api.ts")
  let runLists = 0
  const adapter = createRunAdapter(async () => {
    runLists++
    return new Response(JSON.stringify({ runs: [], supported: true, platform: "darwin" }))
  })
  rtl.render(<App api={api} runAdapter={adapter} />)
  await rtl.waitFor(() => expect(TestStream.last).not.toBeNull())
  await quiet()
  const before = { ...calls }
  const beforeRuns = runLists
  for (let n = 0; n < 20; n++)
    rtl.act(() => TestStream.send("run-changed", `/home/runs/r${n}/host.json`))
  await quiet()
  expect(calls).toEqual(before)
  expect(runLists).toBeGreaterThan(beforeRuns)
})

test("an agent's sign of life reads the task, not the settings, the projects or the update", async () => {
  const { api, calls } = countingApi()
  await started(api)
  const before = { ...calls }
  rtl.act(() => TestStream.send("live-changed", "/home/projects/p/tasks/t/live/a.json"))
  await rtl.waitFor(() => expect(calls.tasks).toBe(before.tasks + 1))
  await quiet()
  expect(calls.projects).toBe(before.projects)
  expect(calls.config).toBe(before.config)
  expect(calls.update).toBe(before.update)
})

test("task files read the task list; the settings, the projects and the update stay as they are", async () => {
  const { api, calls } = countingApi()
  await started(api)
  const before = { ...calls }
  for (const path of ["notes.md", "03-plan.md", "gate.json"])
    rtl.act(() => TestStream.send("task-changed", `/home/projects/p/tasks/t/${path}`))
  await rtl.waitFor(() => expect(calls.tasks).toBeGreaterThan(before.tasks))
  await quiet()
  expect(calls.projects).toBe(before.projects)
  expect(calls.config).toBe(before.config)
  expect(calls.update).toBe(before.update)
})

test("update.json reads the update and nothing else; an artifact reads no task", async () => {
  const { api, calls } = countingApi()
  await started(api)
  const before = { ...calls }
  rtl.act(() => TestStream.send("update-changed"))
  await rtl.waitFor(() => expect(calls.update).toBe(before.update + 1))
  await quiet()
  expect(calls.tasks).toBe(before.tasks)
  expect(calls.projects).toBe(before.projects)
  rtl.act(() => TestStream.send("artifact-changed", "/repo/docs/artifacts/a.html"))
  await quiet()
  expect(calls.tasks).toBe(before.tasks)
  expect(calls.config).toBe(before.config)
  expect(calls.update).toBe(before.update + 1)
})

test("a project file, a reconnect and the viewer coming back read the settings and the projects", async () => {
  const { api, calls } = countingApi()
  await started(api)
  let before = { ...calls }
  rtl.act(() => TestStream.send("task-changed", "/home/projects/p/project.json"))
  await rtl.waitFor(() => expect(calls.projects).toBe(before.projects + 1))
  expect(calls.config).toBe(before.config + 1)
  before = { ...calls }
  rtl.act(() => TestStream.send("hello"))
  await rtl.waitFor(() => expect(calls.projects).toBe(before.projects + 1))
  expect(calls.config).toBe(before.config + 1)
  before = { ...calls }
  rtl.act(() => {
    window.dispatchEvent(new Event("focus"))
  })
  await rtl.waitFor(() => expect(calls.projects).toBe(before.projects + 1))
  expect(calls.config).toBe(before.config + 1)
})

test("a project the command line added shows when its task does, without any project event", async () => {
  // The task list names a project the list does not have yet.
  const { api, calls } = countingApi("later")
  await started(api)
  // The first list read (before the task appeared in it) had no such project, and a second read has it.
  await rtl.waitFor(() => expect(calls.projects).toBeGreaterThan(1))
  const reads = calls.projects
  // Once the project is known, further task events do not read the list again.
  rtl.act(() => TestStream.send("task-changed", "/home/projects/later/tasks/t/notes.md"))
  await rtl.waitFor(() => expect(calls.tasks).toBeGreaterThan(1))
  await quiet()
  expect(calls.projects).toBe(reads)
})

test("the calm pace moves at once after a quiet moment, then once per window, ending on the last event", () => {
  jest.useFakeTimers()
  try {
    let seen = { slow: 0, files: 0, live: 0 }
    function Probe() {
      const events = useEventStream()
      seen = { slow: events.slow, files: events.files, live: events.live }
      return null
    }
    rtl.render(<Probe />)
    rtl.act(() => TestStream.send("task-changed"))
    expect(seen).toEqual({ slow: 1, files: 1, live: 0 })
    // A burst inside the window moves the fast counters and waits to move the calm one.
    for (let i = 0; i < 5; i++)
      rtl.act(() => TestStream.send(i % 2 ? "task-changed" : "live-changed"))
    expect(seen.files).toBe(3)
    expect(seen.live).toBe(3)
    expect(seen.slow).toBe(1)
    rtl.act(() => {
      jest.advanceTimersByTime(SLOW_EVENT_MS + 10)
    })
    expect(seen.slow).toBe(2)
    // Nothing more is pending: no event, no move.
    rtl.act(() => {
      jest.advanceTimersByTime(SLOW_EVENT_MS * 3)
    })
    expect(seen.slow).toBe(2)
  } finally {
    jest.useRealTimers()
  }
})

test("unrelated tasks do not refresh the selected task and hidden events are coalesced", () => {
  let seen = { files: 0, taskFiles: 0 }
  function Probe() {
    const events = useEventStream("/stream", true, "p~selected")
    seen = { files: events.files, taskFiles: events.taskFiles }
    return null
  }
  const visibility = Object.getOwnPropertyDescriptor(document, "visibilityState")
  try {
    rtl.render(<Probe />)
    rtl.act(() =>
      TestStream.send("task-changed", "C:\\home\\projects\\p\\tasks\\other\\03-plan.md"),
    )
    expect(seen).toEqual({ files: 1, taskFiles: 0 })
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" })
    for (let n = 0; n < 100; n++)
      rtl.act(() => TestStream.send("task-changed", "/home/projects/p/tasks/selected/03-plan.md"))
    expect(seen).toEqual({ files: 1, taskFiles: 0 })
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })
    rtl.act(() => document.dispatchEvent(new Event("visibilitychange")))
    expect(seen).toEqual({ files: 2, taskFiles: 1 })
  } finally {
    if (visibility) Object.defineProperty(document, "visibilityState", visibility)
    else Reflect.deleteProperty(document, "visibilityState")
  }
})

test("hidden pages retain one push socket, pace notices and coalesce rendering until visible", () => {
  let seen = { artifacts: 0, taskFiles: 0, notices: 0 }
  function Probe({ task }: { task: string }) {
    const events = useEventStream("/stream", true, task)
    seen = {
      artifacts: events.artifacts,
      taskFiles: events.taskFiles,
      notices: events.noticeVersion,
    }
    return null
  }
  const descriptor = Object.getOwnPropertyDescriptor(document, "visibilityState")
  const visibility = (value: "hidden" | "visible") => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value })
    rtl.act(() => document.dispatchEvent(new Event("visibilitychange")))
  }
  try {
    visibility("hidden")
    const view = rtl.render(<Probe task="p~first" />)
    expect(TestStream.instances).toHaveLength(1)
    expect(TestStream.last?.url).toMatch(/^ws:\/\//)
    rtl.act(() => TestStream.send("hello"))
    expect(seen).toEqual({ artifacts: 0, taskFiles: 0, notices: 1 })
    const first = TestStream.instances[0]
    for (let n = 0; n < 100; n++)
      rtl.act(() => TestStream.send("live-changed", "/home/projects/p/tasks/first/live.json"))
    expect(seen).toEqual({ artifacts: 0, taskFiles: 0, notices: 1 })
    expect(first?.closed).toBe(false)
    view.rerender(<Probe task="p~second" />)
    expect(TestStream.instances).toHaveLength(1)
    visibility("visible")
    expect(TestStream.instances).toHaveLength(1)
    expect(TestStream.instances.filter((source) => !source.closed)).toHaveLength(1)
    expect(seen).toEqual({ artifacts: 1, taskFiles: 1, notices: 1 })
    visibility("visible")
    expect(TestStream.instances).toHaveLength(1)
    view.unmount()
    expect(TestStream.instances.every((source) => source.closed)).toBe(true)
    visibility("hidden")
    visibility("visible")
    expect(TestStream.instances).toHaveLength(1)
  } finally {
    if (descriptor) Object.defineProperty(document, "visibilityState", descriptor)
    else Reflect.deleteProperty(document, "visibilityState")
  }
})

test("a closed push socket reconnects with bounded delay and unmount cancels retries", () => {
  jest.useFakeTimers()
  function Probe() {
    useEventStream()
    return null
  }
  try {
    const view = rtl.render(<Probe />)
    const first = TestStream.last
    if (!first) throw new Error("No initial push socket")
    first.close()
    rtl.act(() => first.onclose?.(new CloseEvent("close")))
    rtl.act(() => jest.advanceTimersByTime(999))
    expect(TestStream.instances).toHaveLength(1)
    rtl.act(() => jest.advanceTimersByTime(1))
    expect(TestStream.instances).toHaveLength(2)
    view.unmount()
    rtl.act(() => jest.advanceTimersByTime(60_000))
    expect(TestStream.instances).toHaveLength(2)
    expect(TestStream.instances.every((source) => source.closed)).toBe(true)
  } finally {
    jest.useRealTimers()
  }
})

test("a hello from another server version reloads the page once; the first and the same never do", async () => {
  const { serverReplaced } = await import("../../src/ui/hooks.ts")
  expect(serverReplaced("14.0.0-dev.1", true)).toBe(false)
  expect(serverReplaced("14.0.0-dev.1")).toBe(false)
  expect(serverReplaced(undefined)).toBe(false)
  expect(serverReplaced("14.0.0-dev.2")).toBe(true)
  // A server without a version (older than this check) never reloads the page.
  expect(serverReplaced(undefined, true)).toBe(false)
  expect(serverReplaced("14.0.0")).toBe(false)
  serverReplaced(undefined, true)
})
