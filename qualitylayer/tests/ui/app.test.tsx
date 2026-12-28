// The whole Cockpit shell on an in-memory Api: it reopens the way the viewer
// left it (filters, grouping, search, panels, last page), an explicit link
// wins, a reopened task that was deleted falls back to Home, and the one
// light/dark toggle writes its choice to the config.

import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test"
import { type Config, DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { taskFiles } from "../../src/core/docs/names.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { chooseOption } from "../helpers/select.ts"
import { chooseFromMore } from "../helpers/taskMore.ts"
import { detail, summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
// The shortcuts follow the platform; these suites press them as on the Mac.
Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true })
const { App } = await import("../../src/ui/App.tsx")
const { ApiError } = await import("../../src/ui/api.ts")
const { PREF } = await import("../../src/ui/prefs.ts")
const { RETRY_MS } = await import("../../src/ui/Trouble.tsx")
const { acknowledgeTourRevision } = await import("../../src/ui/tour/session.ts")

import type { Api } from "../../src/ui/api.ts"
import type { RunAdapter, RunWindow } from "../../src/ui/run-context.tsx"

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

for (const action of ["archive", "delete"] as const)
  test(`${action} immediately leaves Home and Projects clean while task and run refreshes are delayed or fail`, async () => {
    window.history.replaceState(null, "", `/#/task/${encodeURIComponent(TASK.id)}`)
    const neighbour = summary({
      id: "proj~neighbour",
      title: "Another task remains",
      stage: "implement",
    })
    let hold = false
    const rejects: ((reason: Error) => void)[] = []
    const delayed = <T,>() => new Promise<T>((_resolve, reject) => rejects.push(reject))
    const archive = mock(async () => {
      hold = true
      return { archived: true }
    })
    const deleteTask = mock(async () => {
      hold = true
      return { plan: null }
    })
    const { api } = fakeApi(
      {},
      {
        tasks: () => (hold ? delayed() : Promise.resolve([TASK, neighbour])),
        archive,
        deleteTask,
      },
    )
    const retained = [TASK, neighbour].map(
      (task): RunWindow => ({
        id: `run-${task.id}`,
        task: task.id,
        purpose: { kind: "new-task", request: task.title },
        agent: "claude-code",
        status: "running",
        cwd: "/repo",
        title: task.title,
        generation: 1,
        startedAt: "2026-10-20T07:00:00Z",
        updatedAt: "2026-10-20T07:00:00Z",
        idempotencyKey: task.id,
        startPhase: "ready",
        resumeLine: "fixture",
      }),
    )
    const before = JSON.stringify(retained)
    const control = mock(async () => undefined)
    const adapter: RunAdapter = {
      list: () => (hold ? delayed() : Promise.resolve(retained)),
      start: async () => retained[0] as RunWindow,
      control,
      attach: () =>
        ({
          mount: async () => {},
          write: () => {},
          onInput: () => () => {},
          resize: () => {},
          focus: () => {},
          dispose: () => {},
          setTheme: () => {},
        }) as never,
    }
    const view = rtl.render(<App api={api} events={false} runAdapter={adapter} />)
    await view.findByTestId("task-head")
    await rtl.act(async () => {})
    await chooseFromMore(rtl, view, action === "archive" ? "Archive" : "Delete…")
    rtl.fireEvent.click(
      await rtl.screen.findByRole("button", {
        name: action === "delete" ? "Delete task" : "Stop and archive",
      }),
    )
    await view.findByTestId("home")
    expect(view.queryByText(TASK.title)).toBeNull()
    expect(view.getAllByText(neighbour.title).length).toBeGreaterThan(0)
    await rtl.waitFor(() => expect(rejects.length).toBeGreaterThan(0))
    await rtl.act(async () => {
      for (const reject of rejects.splice(0)) reject(new Error("Refresh unavailable"))
    })
    expect(view.queryByText(TASK.title)).toBeNull()
    expect(view.getAllByText(neighbour.title).length).toBeGreaterThan(0)
    expect(control).not.toHaveBeenCalled()
    expect(JSON.stringify(retained)).toBe(before)
  })

const TASK = summary({ id: "proj~2026-09-18-add-version-flag", stage: "plan" })

function fakeApi(start: Partial<Config> = {}, extra: Record<string, unknown> = {}) {
  let config: Config = { ...DEFAULT_CONFIG, ...start }
  const patches: unknown[] = []
  const api = {
    tasks: async () => [TASK],
    projects: async () => [{ id: "proj", name: "fixture", paths: ["/repo"], lastSeen: 1 }],
    config: async () => config,
    putConfig: async (patch: unknown) => {
      patches.push(patch)
      config = { ...config, ...(patch as Partial<Config>) }
      return config
    },
    identity: async () => {
      throw new Error("offline")
    },
    team: async () => {
      throw new Error("offline")
    },
    subagents: async () => [],
    links: async () => [],
    find: async () => [],
    task: async (id: string) => {
      if (id !== TASK.id) throw new ApiError(`unknown task "${id}"`, 404, "no_task")
      return detail({ ...TASK })
    },
    doc: async () => ({
      name: "01-plan.md",
      markdown: "# Task",
      validation: { valid: true, errors: [] },
    }),
    comments: async () => [],
    ...extra,
  } as unknown as Api
  return { api, patches }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  acknowledgeTourRevision()
  window.history.replaceState(null, "", "/")
  delete document.documentElement.dataset.theme
})

test("the tour never starts by itself, for a new profile or one that saw an older tour", async () => {
  localStorage.removeItem("ql-tour-content-revision-v1")
  const onTour = mock((_at: number) => {})
  for (const tasks of [async () => [], undefined]) {
    const { api } = fakeApi({}, tasks ? { tasks } : {})
    const view = rtl.render(<App api={api} events={false} onTour={onTour} />)
    await rtl.waitFor(() =>
      expect(
        document.querySelector('[data-testid="home"], [data-testid="first-run"]'),
      ).not.toBeNull(),
    )
    await rtl.act(async () => {
      document.dispatchEvent(new Event("focusout"))
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    view.unmount()
  }
  expect(onTour).not.toHaveBeenCalled()
  expect(window.location.search).not.toContain("tour")
})

async function nativeObserver(
  resources: { name: string; responseEnd: number }[],
  resourceTimingSupported = true,
) {
  const rust = await Bun.file(
    new URL("../../app/src-tauri/src/app_selftest.rs", import.meta.url),
  ).text()
  const script = /const SELF_TEST_SCRIPT: &str = r#"\n([\s\S]*?)\n"#;/.exec(rust)?.[1]
  if (!script) throw new Error("Missing actual native observer script")
  const reports: { ready: boolean; hash: string; tasks: string[] }[] = []
  const frames: FrameRequestCallback[] = []
  const timers: (() => void)[] = []
  let now = 0
  const observedDocument = new Proxy(document, {
    get(target, key) {
      const value = Reflect.get(target, key, target)
      return typeof value === "function" ? value.bind(target) : value
    },
    set(target, key, value) {
      if (key === "title" && String(value).startsWith("ql-selftest:"))
        reports.push(JSON.parse(String(value).slice("ql-selftest:".length)))
      return Reflect.set(target, key, value, target)
    },
  })
  new Function(
    "location",
    "window",
    "requestAnimationFrame",
    "setTimeout",
    "document",
    "getComputedStyle",
    "performance",
    "Date",
    script,
  )(
    window.location,
    new EventTarget(),
    (callback: FrameRequestCallback) => frames.push(callback),
    (callback: () => void) => timers.push(callback),
    observedDocument,
    window.getComputedStyle.bind(window),
    resourceTimingSupported ? { getEntriesByType: () => resources } : {},
    { now: () => now },
  )
  return {
    reports,
    frames,
    timers,
    expire: () => {
      now = 26000
    },
  }
}

test("native Home readiness waits for delayed config and run bootstrap before consecutive observations", async () => {
  localStorage.removeItem("ql-tour-content-revision-v1")
  const resources: { name: string; responseEnd: number }[] = [
    { name: `${location.origin}/api/machines`, responseEnd: 1 },
  ]
  let releaseConfig!: (config: Config) => void
  let releaseRuns!: (runs: RunWindow[]) => void
  const config = new Promise<Config>((resolve) => {
    releaseConfig = resolve
  })
  const runs = new Promise<RunWindow[]>((resolve) => {
    releaseRuns = resolve
  })
  const onTour = mock(() => window.history.replaceState(null, "", "/?tour#/"))
  const { api } = fakeApi(
    {},
    {
      config: async () => {
        const value = await config
        resources.push({ name: `${location.origin}/api/config`, responseEnd: 1 })
        return value
      },
    },
  )
  const adapter: RunAdapter = {
    list: async () => {
      const value = await runs
      resources.push({ name: `${location.origin}/api/agent-runs`, responseEnd: 1 })
      return value
    },
    start: async () => {
      throw new Error("No native turn in this fixture")
    },
    control: async () => undefined,
    attach: () => {
      throw new Error("No terminal in this fixture")
    },
  }
  rtl.render(<App api={api} events={false} onTour={onTour} runAdapter={adapter} />)
  await rtl.waitFor(() =>
    expect(document.querySelectorAll('[data-testid="task-item"]').length).toBeGreaterThan(0),
  )
  const observed = await nativeObserver(resources)
  expect(observed.reports).toHaveLength(0)
  await rtl.act(async () => releaseConfig(DEFAULT_CONFIG))
  observed.timers.shift()?.()
  expect(observed.reports).toHaveLength(0)
  expect(observed.frames).toHaveLength(0)
  await rtl.act(async () => releaseRuns([]))
  // The first coherent observation only remembers the page; the second reports it. No tour intervenes.
  observed.timers.shift()?.()
  expect(observed.frames).toHaveLength(0)
  expect(observed.reports).toHaveLength(0)
  observed.timers.shift()?.()
  expect(observed.reports).toEqual([{ ready: true, tasks: expect.any(Array), hash: "" }])
  expect(onTour).not.toHaveBeenCalled()
  expect(window.location.search).not.toContain("tour")
})

test("native settled Home reports on its second coherent observation and missing same-origin bootstrap fails honestly", async () => {
  const { api } = fakeApi()
  rtl.render(<App api={api} events={false} />)
  await rtl.waitFor(() =>
    expect(document.querySelectorAll('[data-testid="task-item"]').length).toBeGreaterThan(0),
  )
  await rtl.act(async () => {})
  // Home's bootstrap now includes the list of machines: read, and naming none here.
  const observed = await nativeObserver([
    { name: `${location.origin}/api/config`, responseEnd: 1 },
    { name: `${location.origin}/api/agent-runs`, responseEnd: 1 },
    { name: `${location.origin}/api/machines`, responseEnd: 1 },
  ])
  expect(observed.reports).toHaveLength(0)
  observed.timers.shift()?.()
  expect(observed.reports).toEqual([{ ready: true, tasks: expect.any(Array), hash: "" }])
  const missing = await nativeObserver([
    { name: `${location.origin}/api/config`, responseEnd: 1 },
    { name: "https://foreign.invalid/api/agent-runs", responseEnd: 1 },
    { name: `${location.origin}/api/agent-runs`, responseEnd: 0 },
  ])
  expect(missing.reports).toHaveLength(0)
  missing.expire()
  missing.timers.shift()?.()
  expect(missing.reports).toEqual([{ ready: false, tasks: expect.any(Array), hash: "" }])
  const unsupported = await nativeObserver([], false)
  unsupported.expire()
  unsupported.timers.shift()?.()
  expect(unsupported.reports).toEqual([{ ready: false, tasks: expect.any(Array), hash: "" }])
})

test("native task readiness keeps its existing immediate path without Home bootstrap or frames", async () => {
  const destination = `#/task/${TASK.id}/01-plan.md`
  window.history.replaceState(null, "", `/${destination}`)
  const { api } = fakeApi()
  rtl.render(<App api={api} events={false} />)
  // At this width a task page keeps the task rail beside the right sidebar: its tiles are the task list.
  await rtl.waitFor(() =>
    expect(
      document.querySelectorAll('[data-testid="task-item"], [data-testid="rail-task"]').length,
    ).toBeGreaterThan(0),
  )
  await rtl.act(async () => {})
  const observed = await nativeObserver([])
  expect(observed.reports).toEqual([{ ready: true, tasks: expect.any(Array), hash: destination }])
  expect(observed.frames).toHaveLength(0)
  expect(observed.timers).toHaveLength(0)
})

test("native observer skips a current tour but a stale Skip timer cannot replace an explicit task", async () => {
  window.history.replaceState(null, "", "/?tour#/")
  const tour = document.createElement("div")
  tour.dataset.testid = "tour"
  const button = document.createElement("button")
  button.className = "skip"
  button.disabled = true
  Object.defineProperty(button, "getClientRects", { value: () => [{}] })
  const clicked = mock(() => {})
  button.addEventListener("click", clicked)
  tour.append(button)
  document.body.append(tour)
  const stale = await nativeObserver([])
  window.history.replaceState(null, "", "/#/task/proj~task/01-plan.md")
  button.disabled = false
  stale.timers.shift()?.()
  expect(clicked).not.toHaveBeenCalled()
  window.history.replaceState(null, "", "/?tour#/")
  button.disabled = true
  const current = await nativeObserver([])
  button.disabled = false
  current.timers.shift()?.()
  expect(clicked).toHaveBeenCalledTimes(1)
  expect(current.reports).toHaveLength(0)
})

test("a 401 shows the pairing screen, with no tour over it", async () => {
  localStorage.removeItem("ql-tour-content-revision-v1")
  const onTour = mock((_at: number) => {})
  const projects = mock(async () => {
    throw new ApiError("Fixture access refused", 401, "fixture_access")
  })
  const { api } = fakeApi({}, { projects })
  const view = rtl.render(<App api={api} events={false} onTour={onTour} />)
  await view.findByRole("heading", { name: "This browser has no key for QualityLayer yet" })
  await rtl.act(async () => {})
  expect(onTour).not.toHaveBeenCalled()
  expect(projects).toHaveBeenCalledTimes(1)
})

test("a still-missing project asks again once without cycling on loading or dropping its task", async () => {
  const projects = mock(async () => [])
  const { api } = fakeApi({}, { projects })
  const view = rtl.render(<App api={api} events={false} />)
  await rtl.waitFor(() => expect(projects).toHaveBeenCalledTimes(2))
  await rtl.act(async () => new Promise((resolve) => setTimeout(resolve, 30)))
  expect(projects).toHaveBeenCalledTimes(2)
  expect(view.getAllByText(TASK.title).length).toBeGreaterThan(0)
})

test("build transitions refresh task reads, output timestamps do not, and focus repairs a missed event", async () => {
  window.history.replaceState(null, "", `/#/task/${encodeURIComponent(TASK.id)}`)
  let listed: RunWindow[] = []
  let changed: (() => void) | undefined
  let listReads = 0
  let taskReads = 0
  let runReads = 0
  const { api } = fakeApi(
    {},
    {
      tasks: async () => {
        listReads++
        return [TASK]
      },
      task: async () => {
        taskReads++
        return detail({ ...TASK })
      },
    },
  )
  const builder: RunWindow = {
    id: "fixture-builder",
    agent: "claude-code",
    task: TASK.id,
    purpose: { kind: "task", task: TASK.id },
    cwd: "/repo",
    title: "Fixture build",
    generation: 1,
    status: "starting",
    startPhase: "host-started",
    startedAt: "2026-10-16T07:00:00Z",
    updatedAt: "2026-10-16T07:00:00Z",
    idempotencyKey: "fixture-build",
    resumeLine: "fixture",
  }
  const adapter: RunAdapter = {
    list: async () => {
      runReads++
      return listed
    },
    start: async () => builder,
    control: async () => undefined,
    subscribe: (listener) => {
      changed = listener
      return () => {
        changed = undefined
      }
    },
    attach: () => ({
      mount: async () => {},
      write: () => {},
      onInput: () => () => {},
      resize: () => {},
      focus: () => {},
      dispose: () => {},
      setTheme: () => {},
    }),
  }
  rtl.render(<App api={api} events={false} runAdapter={adapter} />)
  await rtl.waitFor(() => expect(taskReads > 0 && listReads > 0 && runReads > 0).toBe(true))
  await rtl.act(async () => {})
  const before = { listReads, taskReads }
  listed = [builder]
  await rtl.act(async () => changed?.())
  expect(listReads).toBeGreaterThan(before.listReads)
  expect(taskReads).toBeGreaterThan(before.taskReads)
  const started = { listReads, taskReads }
  listed = [{ ...builder, updatedAt: "2026-10-16T07:00:10Z" }]
  await rtl.act(async () => changed?.())
  expect({ listReads, taskReads }).toEqual(started)
  listed = [{ ...builder, status: "running", firstPromptAt: "2026-10-16T07:00:11Z" }]
  await rtl.act(async () => changed?.())
  expect(listReads).toBeGreaterThan(started.listReads)
  expect(taskReads).toBeGreaterThan(started.taskReads)
  const beforeIntent = { listReads, taskReads }
  const blocked: RunWindow = {
    ...builder,
    status: "running",
    firstPromptAt: "2026-10-16T07:00:11Z",
    nativeSession: "native-build",
    intent: {
      version: 1,
      target: "human-review",
      driver: "hook",
      task: TASK.id,
      nativeSession: "native-build",
      armedAt: "2026-10-16T07:00:11Z",
      state: "blocked",
      reason: "The helper callback was lost.",
    },
  }
  listed = [blocked]
  await rtl.act(async () => changed?.())
  expect(listReads).toBeGreaterThan(beforeIntent.listReads)
  expect(taskReads).toBeGreaterThan(beforeIntent.taskReads)
  const afterIntent = { listReads, taskReads }
  listed = [{ ...blocked, updatedAt: "2099-01-01T00:00:00Z" }]
  await rtl.act(async () => changed?.())
  expect({ listReads, taskReads }).toEqual(afterIntent)
  const intent = blocked.intent
  if (!intent) throw new Error("The fixture requires a recorded run intent")
  listed = [{ ...blocked, intent: { ...intent, reason: "The process ended while waiting." } }]
  await rtl.act(async () => changed?.())
  expect(listReads).toBeGreaterThan(afterIntent.listReads)
  expect(taskReads).toBeGreaterThan(afterIntent.taskReads)
  const running = { listReads, taskReads, runReads }
  listed = [{ ...builder, status: "stopped" }]
  await rtl.act(async () => rtl.fireEvent.focus(window))
  expect(runReads).toBe(running.runReads + 1)
  expect(listReads).toBeGreaterThan(running.listReads)
  expect(taskReads).toBeGreaterThan(running.taskReads)
})

test("Home drops a stale launch prompt while a real question still counts", async () => {
  let current = summary({
    ...TASK,
    stage: "implement",
    action: "implement",
    session: {
      agent: "claude-code",
      phase: "plan",
      state: "waiting",
      heartbeat: Date.now(),
      since: Date.now(),
      checkout: "/repo",
    },
  })
  const { api } = fakeApi({}, { nativeShell: true, tasks: async () => [current] })
  const builder: RunWindow = {
    id: "bell-builder",
    agent: "claude-code",
    task: TASK.id,
    purpose: { kind: "task", task: TASK.id },
    cwd: "/repo",
    title: TASK.title,
    generation: 1,
    status: "starting",
    startPhase: "host-started",
    startedAt: "2026-10-16T07:00:00Z",
    updatedAt: "2026-10-16T07:00:00Z",
    idempotencyKey: "bell-build",
    resumeLine: "fixture",
  }
  let listed: RunWindow[] = []
  let changed: (() => void) | undefined
  let controls = 0
  const adapter: RunAdapter = {
    list: async () => listed,
    start: async () => builder,
    control: async () => {
      controls++
      return undefined
    },
    subscribe: (listener) => {
      changed = listener
      return () => {
        changed = undefined
      }
    },
    attach: () => ({
      mount: async () => {},
      write: () => {},
      onInput: () => () => {},
      resize: () => {},
      focus: () => {},
      dispose: () => {},
      setTheme: () => {},
    }),
  }
  const view = rtl.render(<App api={api} events={false} runAdapter={adapter} />)
  await rtl.waitFor(() =>
    expect(view.getByTestId("needs-you").querySelector(".hf-count")?.textContent).toBe("1"),
  )
  listed = [builder]
  await rtl.act(async () => changed?.())
  expect(view.getByTestId("needs-you").querySelector(".hf-count")?.textContent).toBe("0")
  expect(current.stage).toBe("implement")
  expect(current.action).toBe("implement")
  current = {
    ...current,
    stage: "plan",
    action: null,
    files: taskFiles(current.projectName, current.slug, "feature", (role) => role === "plan"),
    session: current.session ? { ...current.session, phase: "plan" } : null,
    live: {
      signals: null,
      progress: null,
      needs: [],
      refusal: null,
      question: {
        number: 1,
        text: "May this build change the public format?",
        ahead: null,
        gate: null,
        front: false,
        stopped: null,
      },
    },
  }
  await rtl.act(async () => rtl.fireEvent.focus(window))
  expect(view.getByTestId("needs-you").querySelector(".hf-count")?.textContent).toBe("1")
  expect(current.stage).toBe("plan")
  expect(current.action).toBeNull()
  expect(controls).toBe(0)
})

describe("the Cockpit reopens as it was left", () => {
  test("FirstRun never revives a legacy project question form or answers it", async () => {
    const sent: unknown[] = []
    const { api } = fakeApi(
      {},
      {
        tasks: async () => [],
        homeQuestions: async () => [
          {
            project: { id: "proj", name: "fixture" },
            question: {
              id: "intake",
              question: "Which feedback style?",
              number: 1,
              asked: Date.now(),
              choices: [{ label: "Brief" }, { label: "Detailed" }],
              recommended: 0,
            },
            questionWait: null,
            answeredQuestions: [],
          },
        ],
        homeQuestion: async (...args: unknown[]) => {
          sent.push(args)
        },
      },
    )
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByRole("heading", { name: /^Welcome/ })
    expect(view.queryByText("Which feedback style?")).toBeNull()
    expect(view.queryByTestId("home-questions")).toBeNull()
    expect(view.queryByRole("textbox", { name: "Your own answer" })).toBeNull()
    expect(sent).toEqual([])
  })
  test("the filters, the hidden task list and the last page come back", async () => {
    localStorage.setItem(PREF.need, "you")
    localStorage.setItem(PREF.agent, "codex")
    localStorage.setItem(PREF.nav, "closed")
    localStorage.setItem(PREF.route, "#/artifacts")
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    expect(window.location.hash).toBe("#/artifacts")
    // The task list was collapsed by hand: it stays collapsed to the task rail, whose toggle expands it.
    expect(view.getByTestId("shell").dataset.nav).toBe("closed")
    expect(view.getByTestId("task-rail")).toBeTruthy()
    view.getByRole("button", { name: "Expand the task list" }).click()
    await rtl.waitFor(() => expect(view.getByTestId("shell").dataset.nav).toBe("open"))
    expect(localStorage.getItem(PREF.nav)).toBe("open")
    // What ⌘K narrowed the list to is named, with a way back.
    expect(view.getByTestId("filter-note").textContent).toContain("What needs you · Codex")
  })

  test("a link that names a page wins over the remembered one", async () => {
    localStorage.setItem(PREF.route, "#/settings")
    window.history.replaceState(null, "", `/#/task/${encodeURIComponent(TASK.id)}`)
    const { api } = fakeApi()
    rtl.render(<App api={api} events={false} />)
    expect(window.location.hash).toBe(`#/task/${encodeURIComponent(TASK.id)}`)
  })

  test("the setup and moved pages are never reopened from memory: the install decides those", async () => {
    for (const page of ["#/setup"]) {
      localStorage.setItem(PREF.route, page)
      window.history.replaceState(null, "", "/")
      const { api } = fakeApi()
      const view = rtl.render(<App api={api} events={false} />)
      expect(window.location.hash).not.toBe(page)
      await view.findByTestId("home")
      view.unmount()
    }
  })

  test("a remembered task that was deleted meanwhile falls back to Home", async () => {
    localStorage.setItem(PREF.route, "#/task/proj~gone")
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await rtl.waitFor(() => expect(window.location.hash).toBe("#/"))
    await view.findByTestId("home")
  })
})

describe("opening a task", () => {
  test("never shows the task opened before while the next one loads, and a task seen before shows at once", async () => {
    const other = summary({
      id: "proj~2026-09-19-dark-mode",
      slug: "2026-09-19-dark-mode",
      title: "Dark mode",
    })
    const waiting = new Map<string, () => void>()
    // Each read after the first of a task waits until the test lets it through.
    const reads = new Map<string, number>()
    const { api } = fakeApi(
      {},
      {
        tasks: async () => [TASK, other],
        task: async (id: string) => {
          const row = id === other.id ? other : TASK
          const n = (reads.get(id) ?? 0) + 1
          reads.set(id, n)
          if (id === other.id || n > 1) await new Promise<void>((go) => waiting.set(id, go))
          return detail({ ...row })
        },
      },
    )
    window.history.replaceState(null, "", `/#/task/${encodeURIComponent(TASK.id)}`)
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByRole("heading", { name: TASK.title })

    window.location.hash = `#/task/${encodeURIComponent(other.id)}`
    await rtl.waitFor(() => expect(waiting.has(other.id)).toBe(true))
    expect(view.queryByRole("heading", { name: TASK.title })).toBeNull()
    expect(view.getByText("Opening the task")).toBeDefined()
    waiting.get(other.id)?.()
    await view.findByRole("heading", { name: "Dark mode" })

    // Back to the first task: its detail is read again, and shows before that read ends.
    window.location.hash = `#/task/${encodeURIComponent(TASK.id)}`
    await rtl.waitFor(() => expect(waiting.has(TASK.id)).toBe(true))
    await view.findByRole("heading", { name: TASK.title })
    expect(view.queryByRole("heading", { name: "Dark mode" })).toBeNull()
    waiting.get(TASK.id)?.()
  })
})

describe("one flow, no role", () => {
  test("a first visit asks nothing about how the person works", async () => {
    const { api, patches } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("home")
    expect(document.querySelectorAll('[role="dialog"]').length).toBe(0)
    expect(patches).toEqual([])
  })
})

describe("one light/dark toggle", () => {
  test("follows the system by default and keeps an explicit choice in the config", async () => {
    const { api, patches } = fakeApi({ theme: "system" })
    const view = rtl.render(<App api={api} events={false} />)
    // happy-dom reports a light system: following it sets no attribute.
    const toggle = await view.findByTestId("theme-toggle")
    expect(toggle.getAttribute("aria-label")).toBe("Dark theme")
    expect(document.documentElement.dataset.theme).toBeUndefined()
    toggle.click()
    await rtl.waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"))
    expect(patches).toEqual([{ theme: "dark" }])
    // Every click is a manual choice that holds, even one that matches the system.
    view.getByTestId("theme-toggle").click()
    await rtl.waitFor(() => expect(document.documentElement.dataset.theme).toBe("light"))
    expect(patches).toEqual([{ theme: "dark" }, { theme: "light" }])
  })
})

describe("browser notifications need the browser's permission", () => {
  const real = (globalThis as { Notification?: unknown }).Notification
  const asked: string[] = []
  const fake = (permission: string) => {
    const Fake = Object.assign(() => {}, {
      permission,
      requestPermission: async () => {
        asked.push("asked")
        Fake.permission = "granted"
        return "granted"
      },
    })
    ;(globalThis as { Notification?: unknown }).Notification = Fake
    ;(window as unknown as { Notification?: unknown }).Notification = Fake
  }
  afterEach(() => {
    asked.length = 0
    ;(globalThis as { Notification?: unknown }).Notification = real
    ;(window as unknown as { Notification?: unknown }).Notification = real
  })

  test("undecided browser permission is requested only from Settings", async () => {
    fake("default")
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("home")
    expect(view.queryByTestId("notification-banner")).toBeNull()
    expect(asked).toEqual([])
    window.location.hash = "#/settings/notifications"
    const allow = await view.findByRole("button", { name: "Allow them in this browser" })
    rtl.fireEvent.click(allow)
    await view.findByText("Allowed in this browser.")
    expect(asked).toEqual(["asked"])
  })

  test("no banner once it is granted, or when the notifications are switched off in Settings", async () => {
    fake("granted")
    const granted = rtl.render(<App api={fakeApi().api} events={false} />)
    await granted.findByTestId("home")
    expect(granted.queryByRole("button", { name: "Turn on notifications" })).toBeNull()
    rtl.cleanup()

    fake("default")
    const quiet = fakeApi({
      notifications: { gateOpened: false, taskFinished: false, sound: true },
    })
    const view = rtl.render(<App api={quiet.api} events={false} />)
    await view.findByTestId("home")
    expect(view.queryByRole("button", { name: "Turn on notifications" })).toBeNull()
  })

  test("inside the App the page never asks the browser: the system does, so no banner", async () => {
    fake("denied")
    window.history.replaceState(null, "", "/?in=app")
    const view = rtl.render(<App api={fakeApi().api} events={false} />)
    await view.findByTestId("home")
    expect(view.queryByRole("button", { name: "Turn on notifications" })).toBeNull()
    // There is no bell to blame a browser: Needs you and the system's notifications replace it.
    expect(view.queryByRole("button", { name: /^Notifications/ })).toBeNull()
    rtl.cleanup()

    // A browser asks only after the viewer opens Settings.
    fake("default")
    window.history.replaceState(null, "", "/")
    const browser = rtl.render(<App api={fakeApi().api} events={false} />)
    await browser.findByTestId("home")
    expect(browser.queryByRole("button", { name: "Allow them in this browser" })).toBeNull()
    window.location.hash = "#/settings/notifications"
    expect(await browser.findByRole("button", { name: "Allow them in this browser" })).toBeTruthy()
  })

  test("when the browser blocks them, there is no banner to press and no bell", async () => {
    fake("denied")
    const view = rtl.render(<App api={fakeApi().api} events={false} />)
    await view.findByTestId("home")
    expect(view.queryByRole("button", { name: "Turn on notifications" })).toBeNull()
    expect(view.queryByRole("button", { name: /^Notifications/ })).toBeNull()
  })
})

/** A step in the task's second row, by the start of its spoken name. */
const stepIn = (view: ReturnType<typeof rtl.render>, name: string) =>
  rtl
    .within(view.getByRole("navigation", { name: "The task’s steps" }))
    .getByRole("button", { name: new RegExp(`^${name}`) })

describe("the shell: ⌘K, narrow windows, trouble, the last place", () => {
  const taskHash = `#/task/${encodeURIComponent(TASK.id)}`
  /** A task whose every step has a document, so each tab can be opened. */
  const open = () =>
    detail({
      ...TASK,
      docs: detail().docs.map((d) => ({ ...d, exists: true })),
    })
  const width = (px: number) =>
    Object.defineProperty(window, "innerWidth", { value: px, configurable: true, writable: true })
  afterEach(() => {
    width(1024)
    window.history.replaceState(null, "", "/")
  })

  test("⌘K opens the command box from anywhere; a task found by name opens on Enter", async () => {
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("home")
    rtl.fireEvent.keyDown(window, { key: "k", metaKey: true })
    const box = await rtl.waitFor(() => rtl.within(document.body).getByRole("combobox"))
    rtl.fireEvent.change(box, { target: { value: "version" } })
    await rtl.waitFor(() =>
      expect(rtl.within(document.body).getAllByRole("option")[0]?.textContent).toContain(
        TASK.title,
      ),
    )
    rtl.fireEvent.keyDown(box, { key: "Enter" })
    await rtl.waitFor(() => expect(window.location.hash).toBe(taskHash))
  })

  test("⌘U opens Settings › Usage, ⇧⌘N the new-task card, and a chord closes the open box", async () => {
    // ⇧⌘N is the installed App's: its window says so in its address.
    window.history.replaceState(null, "", "/?in=app")
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("home")
    rtl.fireEvent.keyDown(window, { key: "k", metaKey: true })
    await rtl.waitFor(() => rtl.within(document.body).getByRole("combobox"))
    rtl.fireEvent.keyDown(window, { key: "u", metaKey: true })
    await rtl.waitFor(() => expect(window.location.hash).toBe("#/settings/usage"))
    await rtl.waitFor(() => expect(rtl.within(document.body).queryByRole("combobox")).toBeNull())
    rtl.fireEvent.keyDown(window, { key: "N", metaKey: true, shiftKey: true })
    await rtl.waitFor(() => expect(rtl.within(document.body).getByTestId("new-task")).toBeTruthy())
  })

  test("⌘P opens ⌘K on the open task's files, and does nothing away from a task", async () => {
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("home")
    rtl.fireEvent.keyDown(window, { key: "p", metaKey: true })
    expect(rtl.within(document.body).queryByRole("combobox")).toBeNull()
    window.location.hash = taskHash
    await rtl.waitFor(() => expect(view.getByTestId("task-view")).toBeTruthy())
    rtl.fireEvent.keyDown(window, { key: "p", metaKey: true })
    const box = await rtl.waitFor(() => rtl.within(document.body).getByRole("combobox"))
    expect((box as HTMLInputElement).value).toBe("/")
  })

  test("the sidebar's name filter lives in View options, and a filter chosen in ⌘K narrows the list", async () => {
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("home")
    // The list's filter is the first field of View options; it does not open the command box.
    expect(view.queryByRole("button", { name: "Find a task" })).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: "View options" }))
    expect(view.getByRole("textbox", { name: "Filter by name" })).toBeTruthy()
    rtl.fireEvent.keyDown(window, { key: "k", metaKey: true })
    const box = await rtl.waitFor(() => rtl.within(document.body).getByRole("combobox"))
    rtl.fireEvent.change(box, { target: { value: "needs you" } })
    chooseOption(
      rtl,
      await rtl.waitFor(() =>
        rtl.within(document.body).getByRole("option", { name: /Show only what needs you/ }),
      ),
    )
    await rtl.waitFor(() =>
      expect(view.getByTestId("filter-note").textContent?.toLowerCase()).toContain("needs you"),
    )
    expect(localStorage.getItem(PREF.need)).toBe("you")
  })

  test("below 1100 px the task list and the right sidebar share one slot: opening one steps the other aside", async () => {
    width(1024)
    window.history.replaceState(null, "", taskHash)
    const { api } = fakeApi({}, { task: async () => open() })
    const view = rtl.render(<App api={api} events={false} />)
    const rail = async () => await view.findByTestId("right-sidebar")
    await rtl.waitFor(() => expect(view.getByTestId("shell").dataset.nav).toBe("closed"))
    expect((await rail()).hasAttribute("inert")).toBe(false)
    // The collapsed list is the task rail, beside the right sidebar: it never takes the shared slot.
    expect(view.getByTestId("task-rail")).toBeTruthy()
    // Expanding the list closes Files / Feedback, so the list keeps its width and the page its room.
    view.getByRole("button", { name: "Expand the task list" }).click()
    await rtl.waitFor(() => expect(view.getByTestId("shell").dataset.nav).toBe("open"))
    await rtl.waitFor(async () => expect((await rail()).hasAttribute("inert")).toBe(true))
    // Closing the list gives the right sidebar back, as the person had it.
    view.getByRole("button", { name: "Hide the task list" }).click()
    await rtl.waitFor(() => expect(view.getByTestId("shell").dataset.nav).toBe("closed"))
    await rtl.waitFor(async () => expect((await rail()).hasAttribute("inert")).toBe(false))
  })

  test.each(["closed", "open"] as const)(
    "the task list stays %s while the person moves between tasks (task rail, issue #231)",
    async (choice) => {
      width(1280)
      localStorage.setItem(PREF.nav, choice)
      const other = summary({
        id: "proj~2026-09-19-dark-mode",
        slug: "2026-09-19-dark-mode",
        title: "Dark mode",
      })
      const { api } = fakeApi(
        {},
        {
          tasks: async () => [TASK, other],
          task: async (id: string) => detail({ ...(id === other.id ? other : TASK) }),
        },
      )
      window.history.replaceState(null, "", taskHash)
      const view = rtl.render(<App api={api} events={false} />)
      await view.findByRole("heading", { name: TASK.title })
      const shown = () => {
        expect(view.getByTestId("shell").dataset.nav).toBe(choice)
        expect(view.queryByTestId("task-rail") !== null).toBe(choice === "closed")
      }
      shown()
      window.location.hash = `#/task/${encodeURIComponent(other.id)}`
      await view.findByRole("heading", { name: "Dark mode" })
      shown()
      expect(localStorage.getItem(PREF.nav)).toBe(choice)
    },
  )

  test("below 900 px the task list is a Menu button that opens it as a sheet", async () => {
    width(700)
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("home")
    expect(view.queryByTestId("sidebar")).toBeNull()
    const menu = view.getByRole("button", { name: /^Menu/ })
    expect(menu.textContent).toMatch(/^Menu/)
    rtl.fireEvent.click(menu)
    const sheet = await rtl.waitFor(() => rtl.within(document.body).getByTestId("sidebar"))
    // The sheet holds the same list: the tasks under their project.
    expect(rtl.within(sheet).getByTestId("project-group")).toBeDefined()
    // Picking a task closes the sheet and opens the task.
    rtl.fireEvent.click(rtl.within(sheet).getAllByTestId("task-item")[0] as HTMLElement)
    await rtl.waitFor(() => expect(window.location.hash).toBe(taskHash))
    await rtl.waitFor(() =>
      expect(rtl.within(document.body).queryByTestId("sidebar") === null).toBe(true),
    )
  })

  test("at 899 px the list is a Menu sheet; at 900 px and above it is a column with no Menu button", async () => {
    width(899)
    const narrow = fakeApi()
    const small = rtl.render(<App api={narrow.api} events={false} />)
    await small.findByTestId("home")
    expect(small.getByRole("button", { name: /^Menu/ })).toBeDefined()
    small.unmount()
    width(900)
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("home")
    expect(view.getByTestId("sidebar")).toBeDefined()
    expect(view.queryByRole("button", { name: /^Menu/ })).toBeNull()
  })

  test("a server that cannot be reached shows one red line, and the page asks again until it answers", async () => {
    let up = false
    let reads = 0
    const { api } = fakeApi(
      {},
      {
        tasks: async () => {
          reads++
          if (!up) throw new TypeError("Failed to fetch")
          return [TASK]
        },
      },
    )
    // The page asks again every RETRY_MS; that interval is held and run by hand, other timers run.
    const held = new Map<number, () => void>()
    let sequence = -1
    const nativeSet = globalThis.setInterval
    const nativeClear = globalThis.clearInterval
    const set = spyOn(globalThis, "setInterval").mockImplementation(((
      callback: () => void,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (delay !== RETRY_MS) return nativeSet(callback, delay, ...args)
      const id = sequence--
      held.set(id, callback)
      return id
    }) as typeof setInterval)
    const clear = spyOn(globalThis, "clearInterval").mockImplementation(((id: number) => {
      if (!held.delete(id)) nativeClear(id)
    }) as typeof clearInterval)
    try {
      const view = rtl.render(<App api={api} events={false} />)
      const line = await view.findByTestId("server-down")
      expect(line.textContent).toContain("cannot reach QualityLayer on this computer")
      expect(held.size).toBe(1)
      const before = reads
      up = true
      await rtl.act(async () => {
        for (const callback of held.values()) callback()
      })
      await rtl.waitFor(() => expect(reads).toBeGreaterThan(before))
      await rtl.waitFor(() => expect(view.queryByTestId("server-down") === null).toBe(true))
    } finally {
      set.mockRestore()
      clear.mockRestore()
    }
  })

  test("in a browser tab with ?in=app a click on a step tab switches the step (beta.13 bug 3)", async () => {
    window.history.replaceState(null, "", `/?in=app${taskHash}`)
    // Every step reached, so each tab of the track can be clicked.
    const { api } = fakeApi({}, { task: async () => ({ ...open(), stage: "verify" as const }) })
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByRole("heading", { name: TASK.title })
    rtl.fireEvent.click(stepIn(view, "Implement"))
    await rtl.waitFor(() => expect(window.location.hash).toBe(`${taskHash}/checkpoint`))
    rtl.fireEvent.click(stepIn(view, "Plan"))
    await rtl.waitFor(() => expect(window.location.hash).toBe(`${taskHash}/01-plan.md`))
    await rtl.waitFor(() => expect(stepIn(view, "Plan").getAttribute("aria-current")).toBe("step"))
    expect(window.location.search).toBe("?in=app")
  })

  describe("scroll position per route", () => {
    const scroller = (view: ReturnType<typeof rtl.render>) =>
      view.getByTestId("task-scroll") as HTMLElement
    const kept = () =>
      JSON.parse(localStorage.getItem(PREF.scroll) ?? "{}") as Record<string, number>

    test("reopening a task puts it back where it was scrolled, after the task has loaded", async () => {
      localStorage.setItem(PREF.scroll, JSON.stringify({ [`${taskHash} ${open().stage}`]: 640 }))
      window.history.replaceState(null, "", `/${taskHash}`)
      const { api } = fakeApi({}, { task: async () => open() })
      const view = rtl.render(<App api={api} events={false} />)
      await view.findByRole("heading", { name: TASK.title })
      await rtl.waitFor(() => expect(scroller(view).scrollTop).toBe(640))
    })

    test("each route keeps its own position, and the page stores it as it is scrolled", async () => {
      window.history.replaceState(null, "", `/${taskHash}/verify`)
      const { api } = fakeApi({}, { task: async () => ({ ...open(), stage: "verify" as const }) })
      const view = rtl.render(<App api={api} events={false} />)
      await view.findByRole("heading", { name: TASK.title })
      await rtl.waitFor(() => expect(scroller(view)).toBeDefined())
      const box = scroller(view)
      box.scrollTop = 300
      box.dispatchEvent(new window.Event("scroll"))
      await rtl.waitFor(() => expect(kept()[`${taskHash}/verify`]).toBe(300))
      // Another page of the task has its own place; the first one is not touched.
      window.location.hash = `${taskHash}/01-plan.md`
      await rtl.waitFor(() =>
        expect(stepIn(view, "Plan").getAttribute("aria-current")).toBe("step"),
      )
      scroller(view).scrollTop = 90
      scroller(view).dispatchEvent(new window.Event("scroll"))
      await rtl.waitFor(() => expect(kept()[`${taskHash}/01-plan.md`]).toBe(90))
      expect(kept()[`${taskHash}/verify`]).toBe(300)
    })

    test("Home and Settings keep their place too", async () => {
      localStorage.setItem(PREF.scroll, JSON.stringify({ "#/": 120, "#/settings": 55 }))
      const { api } = fakeApi()
      const home = rtl.render(<App api={api} events={false} />)
      const box = await home.findByTestId("home")
      await rtl.waitFor(() => expect(box.scrollTop).toBe(120))
      home.unmount()
      window.history.replaceState(null, "", "/#/settings")
      const settings = rtl.render(<App api={api} events={false} />)
      const page = await settings.findByTestId("settings")
      await rtl.waitFor(() => expect(page.scrollTop).toBe(55))
    })

    test("a page the viewer scrolled before it finished loading is left where they put it", async () => {
      localStorage.setItem(PREF.scroll, JSON.stringify({ "#/": 500 }))
      const { api } = fakeApi()
      const view = rtl.render(<App api={api} events={false} />)
      const box = await view.findByTestId("home")
      rtl.fireEvent.wheel(box)
      box.scrollTop = 10
      await new Promise((resolve) => setTimeout(resolve, 400))
      expect(box.scrollTop).toBe(10)
    })
  })
})

describe("Settings take the sidebar's place", () => {
  const taskHash = `#/task/${encodeURIComponent(TASK.id)}`
  const nav = (view: ReturnType<typeof rtl.render>) => view.getByTestId("settings-nav")
  afterEach(() => window.history.replaceState(null, "", "/"))

  test("the task list steps aside for Back, a search and the sections; no top bar says Settings", async () => {
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("home")
    expect(view.queryByTestId("settings-nav")).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: "Settings" }))
    await view.findByTestId("settings")
    expect(window.location.hash).toBe("#/settings")
    expect(view.queryByTestId("sidebar")).toBeNull()
    expect(rtl.within(nav(view)).getByRole("button", { name: "Back" })).toBeTruthy()
    expect(rtl.within(nav(view)).getByRole("searchbox", { name: "Find a setting" })).toBeTruthy()
    expect(view.queryByTestId("top-bar")).toBeNull()
    expect(view.getByRole("heading", { level: 1 }).textContent).toBe("General")
    // a section opens its own page, in the same column
    rtl.fireEvent.click(rtl.within(nav(view)).getByRole("button", { name: "About" }))
    await rtl.waitFor(() => expect(window.location.hash).toBe("#/settings/about"))
    await rtl.waitFor(() =>
      expect(view.getByRole("heading", { level: 1 }).textContent).toBe("About"),
    )
    expect(
      rtl.within(nav(view)).getByRole("button", { name: "About" }).getAttribute("aria-current"),
    ).toBe("page")
  })

  test("Back puts the person where they were: Home, or a task with the page it showed", async () => {
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("home")
    rtl.fireEvent.click(view.getByRole("button", { name: "Settings" }))
    await view.findByTestId("settings")
    rtl.fireEvent.click(rtl.within(nav(view)).getByRole("button", { name: "Back" }))
    await view.findByTestId("home")
    expect(window.location.hash).toBe("#/")
    expect(view.queryByTestId("settings-nav")).toBeNull()
    expect(view.getByTestId("sidebar")).toBeTruthy()

    window.location.hash = taskHash
    await view.findByRole("heading", { name: TASK.title })
    rtl.fireEvent.click(view.getByRole("button", { name: "Settings" }))
    await view.findByTestId("settings")
    rtl.fireEvent.click(rtl.within(nav(view)).getByRole("button", { name: "About" }))
    await rtl.waitFor(() => expect(window.location.hash).toBe("#/settings/about"))
    rtl.fireEvent.click(rtl.within(nav(view)).getByRole("button", { name: "Back" }))
    await rtl.waitFor(() => expect(window.location.hash).toBe(taskHash))
    await view.findByRole("heading", { name: TASK.title })
  })

  test("with the task list hidden, Settings still show their sidebar and no top bar", async () => {
    localStorage.setItem(PREF.nav, "closed")
    window.history.replaceState(null, "", "/#/settings/about")
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("settings")
    expect(nav(view)).toBeTruthy()
    expect(view.getByTestId("shell").dataset.nav).toBe("open")
    expect(view.queryByTestId("top-bar")).toBeNull()
    expect(view.getByRole("separator", { name: "Resize the sidebar" })).toBeTruthy()
    expect(view.queryByRole("separator", { name: "Resize the task list" })).toBeNull()
    // what the person chose for the task list is kept: it is hidden again after Back
    rtl.fireEvent.click(rtl.within(nav(view)).getByRole("button", { name: "Back" }))
    await view.findByTestId("home")
    expect(view.getByTestId("shell").dataset.nav).toBe("closed")
  })

  test("after Back, focus is on the control that opened Settings", async () => {
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("home")
    rtl.fireEvent.click(view.getByRole("button", { name: "Settings" }))
    await view.findByTestId("settings")
    rtl.fireEvent.click(rtl.within(nav(view)).getByRole("button", { name: "Back" }))
    await view.findByTestId("home")
    await rtl.waitFor(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Settings"),
    )
  })

  test("with the task list hidden, focus after Back waits for the page's heading", async () => {
    localStorage.setItem(PREF.nav, "closed")
    window.history.replaceState(null, "", taskHash)
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByRole("heading", { name: TASK.title })
    window.location.hash = "#/settings/about"
    await view.findByTestId("settings")
    expect(view.queryByTestId("sidebar")).toBeNull()
    rtl.fireEvent.click(rtl.within(nav(view)).getByRole("button", { name: "Back" }))
    const heading = await view.findByRole("heading", { name: TASK.title })
    // the task was read again and its heading arrived after the route did: focus follows it
    await rtl.waitFor(() => expect(document.activeElement === heading).toBe(true))
  })

  test("a settings page opened by link has nothing before it: Back goes Home", async () => {
    window.history.replaceState(null, "", "/#/settings/team")
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("settings")
    rtl.fireEvent.click(rtl.within(nav(view)).getByRole("button", { name: "Back" }))
    await view.findByTestId("home")
    expect(window.location.hash).toBe("#/")
  })

  test("the search opens a section by what it holds, and a row by its label", async () => {
    window.history.replaceState(null, "", "/#/settings")
    const { api } = fakeApi()
    const view = rtl.render(<App api={api} events={false} />)
    await view.findByTestId("settings")
    const search = rtl.within(nav(view)).getByRole("searchbox", { name: "Find a setting" })
    rtl.fireEvent.change(search, { target: { value: "sound" } })
    rtl.fireEvent.click(rtl.within(nav(view)).getByRole("button", { name: "Notifications" }))
    await rtl.waitFor(() => expect(window.location.hash).toBe("#/settings/notifications"))

    rtl.fireEvent.change(search, { target: { value: "quit" } })
    rtl.fireEvent.click(
      rtl.within(nav(view)).getByRole("button", { name: "When you quit the App" }),
    )
    await rtl.waitFor(() => expect(window.location.hash).toBe("#/settings/sessions"))
    // the row is marked while it is shown
    await rtl.waitFor(() =>
      expect(view.container.querySelector(".q-sr[data-found]")).not.toBeNull(),
    )
    expect(view.container.querySelector(".q-sr[data-found] .q-sr-n")?.textContent?.trim()).toBe(
      "When you quit the App",
    )
  })
})
