// Task read, diff, and homeFacts routes for the demo API (api.ts).

import { CHECKS_RECORD } from "../../core/docs/names.ts"
import { calendarPeriods, homeFacts } from "../../core/interaction-shell/home.ts"
import { agentIdOf, shellStatus } from "../../core/interaction-shell/status.ts"
import { openCount } from "../../core/items.ts"
import { needsOf } from "../../core/needs.ts"
import type { Api, TaskDetail } from "../api.ts"
import { clone } from "./api-config.ts"
import {
  promoteDemoChat,
  readPlanRevisions,
  readTaskDoc,
  readTaskEvidence,
  readTaskRecord,
  readTaskSections,
  readTaskWalkthrough,
  rejectDemoReviewSource,
} from "./api-task-docs.ts"
import { chatLive, withTaskAsks } from "./api-tasks-init.ts"
import { atWork } from "./at-work.ts"
import { chatChanges, chatFileDiff } from "./chat-changes.ts"
import { demoCost } from "./cost.ts"
import { EXPORT_TASK, exportItems, extraTask } from "./items.ts"
import { withOrigin } from "./shared-pages.ts"
import { changesOf, smallDiff } from "./small-changes.ts"
import { resultDescription, withDescription } from "./stop-description.ts"
import { placeOf, storyOfTask, tellsBilling, tellsBug } from "./story-place.ts"
import { DEMO_TASK_ID, MOMENT_IDS, type Moment } from "./task/index.ts"
import { isSmallChange } from "./task/light.ts"
import { demoVerificationRuns } from "./task/verify.ts"
import { demoFileDiff, demoScreens } from "./task/walkthrough.ts"
import { taskFileDiff, taskWalkthrough } from "./walkthrough.ts"

const PULL_REQUEST_BODY = "records/pull-request-body.md"

export type DemoTaskReadDeps = {
  tasks: () => TaskDetail[]
  get: (id: string) => TaskDetail
  moment: Moment
  chatFixture: string | null
  chatRunning: boolean
  params: URLSearchParams
  onChange: () => void
}

/** Since when a task waits for the person, as the server says it: its open gate's time, else its agent's. */
function waitsSince(t: TaskDetail): number | null {
  if (t.waitingSince !== null) return t.waitingSince
  if (t.gate?.decision === "pending") return t.gate.opened
  const { state } = shellStatus(t, Date.now())
  const waits = t.action !== null || state === "waits-for-you" || state === "stopped"
  return waits ? (t.session?.since ?? null) : null
}

function summarizeTask(t: TaskDetail, chatRunning: boolean): TaskDetail {
  if (chatRunning && t.id === DEMO_TASK_ID) return { ...t, live: chatLive(Date.now()) }
  const extra = extraTask(t.id, t.comments)
  if (extra !== null)
    return { ...t, openItems: openCount(extra.items), needs: needsOf(extra.items) }
  if (t.id === EXPORT_TASK) {
    const items = exportItems(t.comments)
    return { ...t, openItems: openCount(items), needs: needsOf(items) }
  }
  return atWork(t)
}

function computeHomeFacts(
  all: TaskDetail[],
  { project, agent, timezone }: Parameters<Api["homeFacts"]>[0],
) {
  const now = Date.now()
  const scoped = all.filter(
    (t) => (!project || t.project === project) && (!agent || agentIdOf(t) === agent),
  )
  const ids = new Set(scoped.map((t) => t.id))
  const costs = Object.fromEntries(all.map((t) => [t.id, demoCost(t.id, t.stage).total.usd]))
  const calls = all.map((t, index) => ({
    at: now - index * 18 * 3_600_000,
    taskId: t.id,
    title: t.title,
    usd: costs[t.id] ?? 0,
  }))
  const periods = calendarPeriods(now, timezone)
  const spending = Object.fromEntries(
    Object.entries(periods).map(([period, range]) => {
      const rows = calls
        .filter(
          (call) =>
            ids.has(call.taskId) && call.at >= range.from && call.at < Math.min(now + 1, range.to),
        )
        .map((call) => ({ id: call.taskId, title: call.title, usd: call.usd }))
      const unpriced = rows.some((row) => row.id === all[0]?.id)
        ? [{ model: "illustrative-unpriced-model", tokens: 349_000_000 }]
        : []
      return [period, { usd: rows.reduce((sum, row) => sum + row.usd, 0), tasks: rows, unpriced }]
    }),
  )
  return homeFacts(scoped, now, timezone, costs, {}, spending)
}

/** The recorded runs, where the story is now: a decision may have moved it on since the page opened. */
function runsOf(id: string, opened: Moment) {
  if (!tellsBilling(id)) return []
  return demoVerificationRuns(MOMENT_IDS.find((each) => each === placeOf(id)?.at) ?? opened)
}

/** The change with its built screens, once there is a result. */
async function walkOf(task: TaskDetail, chatFixture: string | null) {
  const walk = readTaskWalkthrough(task, chatFixture)
  const built = tellsBilling(task.id) && !chatFixture && task.stops?.verify?.page
  return built ? { ...walk, screens: await demoScreens(isSmallChange(task)) } : walk
}

async function readRecord(task: TaskDetail, path: string): Promise<string> {
  const written = path === PULL_REQUEST_BODY ? await resultDescription(task) : null
  return written ?? readTaskRecord(task, path)
}

export function buildTaskReadRoutes(deps: DemoTaskReadDeps) {
  const { get, moment, chatFixture, chatRunning, params, onChange } = deps
  const listTasks = async () =>
    clone(deps.tasks())
      .filter((task) => !params.has("chat-entry") || task.slug.startsWith("demo-"))
      .map((t) => summarizeTask({ ...t, waitingSince: waitsSince(t) }, chatRunning))

  return {
    verificationScreens: async (id: string) => ({ screens: [], runs: runsOf(id, moment) }),
    walkthrough: async (id: string) => walkOf(get(id), chatFixture),
    tasks: listTasks,
    task: async (id: string) => {
      const task = withOrigin(await withDescription(withTaskAsks(atWork(get(id)), params)), params)
      return tellsBug(id) ? (await import("./bug-run.ts")).withBugRun(task) : task
    },
    chatPromotion: async (id: string) => ({
      allowed: get(id).stage === "chat" && chatFixture !== "helpers",
      running: chatFixture === "helpers" ? ["the export tests"] : [],
    }),
    promoteChat: async (id: string, type: Parameters<Api["promoteChat"]>[1]) =>
      promoteDemoChat(get(id), type, chatFixture, onChange),
    sections: async (id: string, name: string) => readTaskSections(get(id), id, name),
    planRevisions: async (id: string) => readPlanRevisions(get(id), id),
    doc: async (id: string, name: string) => readTaskDoc(get(id), id, name, chatFixture),
    evidence: async (id: string, name: string) => {
      get(id)
      return readTaskEvidence(id, name)
    },
    taskRecords: async (id: string) =>
      get(id).records?.includes("checks.md")
        ? [
            {
              name: CHECKS_RECORD,
              label: "Checks",
              exists: true,
              status: "record",
              approved: false,
            },
          ]
        : [],
    record: async (id: string, path: string) => readRecord(get(id), path),
    cost: async (id: string) => demoCost(id, get(id).stage),
    homeFacts: async (scope: Parameters<Api["homeFacts"]>[0]) =>
      computeHomeFacts(await listTasks(), scope),
    changes: async (id: string) => {
      const task = get(id)
      if (chatFixture && id === DEMO_TASK_ID) return chatChanges()
      return storyOfTask(id) !== undefined
        ? changesOf(readTaskWalkthrough(task, null))
        : changesOf(taskWalkthrough(id) ?? { files: [] })
    },
    clearTaskChanges: async (id: string) => {
      get(id)
      onChange()
      return { cleared: true as const }
    },
    fileDiff: async (id: string, path: string) =>
      tellsBilling(id)
        ? chatFixture
          ? chatFileDiff(path)
          : (smallDiff(path) ?? demoFileDiff(path))
        : (smallDiff(path) ?? taskFileDiff(id, path)),
    reviewFileSource: async (id: string, request: { path: string }) => {
      get(id)
      return rejectDemoReviewSource(id, request.path, chatFixture)
    },
  }
}
