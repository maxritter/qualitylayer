// Home on the days the plain demo does not show, asked for in the address: `?home=quiet` (nothing waits
// and nothing runs), `?home=running` (one agent works) and `?home=new` (before the first task). They
// list a part of the demo's own tasks and Board. Illustrative data only.
import type { HistorySession } from "../../core/agents/history-sessions.ts"
import type { BoardAction } from "../../core/board/types.ts"
import type { TaskDetail } from "../api.ts"
import type { createDemoApi } from "./api.ts"

const DAYS = ["quiet", "running", "new"] as const
export type HomeDay = (typeof DAYS)[number]
type Demo = ReturnType<typeof createDemoApi>

const HOUR = 3_600_000

/** The demo's own tasks that each day lists. */
const LISTED: Record<HomeDay, readonly string[]> = {
  new: [],
  quiet: ["previews", "header", "audit"],
  running: ["webhook", "previews", "header", "audit"],
}

const PASSED = ["test", "lint"].map((name) => ({
  name,
  result: "passed" as const,
  detail: "passed",
}))

export function homeDayFrom(search: string): HomeDay | undefined {
  const asked = new URLSearchParams(search).get("home")
  return DAYS.find((day) => day === asked)
}

/** An approved change whose open pull request passed its checks: only the merge is left. */
function settled(task: TaskDetail): TaskDetail {
  const { pullRequest } = task
  if (pullRequest?.state !== "open") return task
  const waiting = { ...pullRequest.waiting, threads: 0, threadIds: [], failing: 0, fixReady: false }
  return {
    ...task,
    pullRequest: { ...pullRequest, checks: PASSED, waiting, changesRequested: false },
  }
}

const sessionsAt = (path: string): HistorySession[] => {
  const session = (id: string, agent: string, title: string, messages: number, hours: number) =>
    ({ id, agent, cwd: path, title, messages, at: Date.now() - hours * HOUR }) as HistorySession
  if (path === "/demo/acme/payments")
    return [
      session("s1", "claude-code", "Why does the nightly export skip archived accounts?", 24, 3),
      session("s3", "claude-code", "Split the invoice worker into two queues", 41, 48),
    ]
  return path === "/demo/acme/web"
    ? [session("s2", "codex", "Make the pricing table readable on small windows", 12, 26)]
    : []
}

/** Before the first task: two projects, no lessons, and the sessions the person's agents already have. */
const freshApi = (base: Demo["api"]): Partial<Demo["api"]> => ({
  projects: async () => (await base.projects()).filter(({ id }) => id === "pay" || id === "web"),
  memory: undefined,
  agentHistory: {
    sessions: async (path: string) => {
      const sessions = sessionsAt(path)
      return { total: sessions.length, sessions }
    },
    resume: async () => {
      throw new Error("This illustrative session cannot be resumed.")
    },
  },
})

/** The day's Board: its ideas and the cards of the tasks it lists. */
function dayBoard(base: Demo["board"], fresh: boolean, listed: ReadonlySet<string>): Demo["board"] {
  // The queue is empty on these days, so an idea started here is planned at once.
  for (const id of ["B-20", "B-19", "B-16"]) base.write("pay", { op: "archive", id })
  const started = new Set<string>()
  const read = (project: string) => {
    const board = base.read(project)
    if (fresh) return { ...board, cards: [], inbox: [], activity: [] }
    const cards = board.cards.filter(
      ({ id, state, task }) =>
        state === "idea" || started.has(id) || (task !== undefined && listed.has(task)),
    )
    return { ...board, cards }
  }
  const write = (project: string, action: BoardAction) => {
    if (action.id !== undefined) started.add(action.id)
    base.write(project, action)
    return read(project)
  }
  return { ...base, read, write }
}

export function withHomeDay(demo: Demo, day: HomeDay | undefined): Demo {
  if (day === undefined) return demo
  const { api: base } = demo
  const seeded = base.tasks().then((all) => new Set(all.map((task) => task.id)))
  const listed = new Set(LISTED[day])
  const fresh = day === "new"
  const api: Demo["api"] = {
    ...base,
    // A task started on this page is listed at once, whatever the day.
    tasks: async () => {
      const [all, known] = await Promise.all([base.tasks(), seeded])
      return all
        .filter((task) => listed.has(task.id) || !known.has(task.id))
        .map((task) => settled(task as TaskDetail))
    },
    task: async (id) => settled(await base.task(id)),
    ...(fresh ? freshApi(base) : {}),
  }
  return { ...demo, api, board: dayBoard(demo.board, fresh, listed) }
}
