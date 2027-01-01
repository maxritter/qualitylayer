// Task initialization, fixture overlays, and allocation helpers for the demo API (api.ts).

import { taskFiles } from "../../core/docs/names.ts"
import { openCount } from "../../core/items.ts"
import type { Project, TaskDetail } from "../api.ts"
import type { RunStart } from "../run-context.tsx"
import { clone } from "./api-config.ts"
import { withApproveChoices } from "./approve-choices.ts"
import { makeTasks, momentTasks } from "./fixtures.ts"
import { NO_FACTORY, ON_PAYMENTS, ON_STANDARD } from "./identity.ts"
import { CROWD_TASKS, type DemoVariant, EXPORT_TASK, exportItems, extraTask } from "./items.ts"
import { liveReportOf, signalsOf, todoOf } from "./live-rows.ts"
import { applyReviewOnlyFixture } from "./review-only.ts"
import type { Story } from "./story-place.ts"
import { DEMO_TASK_ID, demoTask, type Moment } from "./task/index.ts"
import { demoPlanEntry } from "./task/plan-entry.ts"

export function chatLive(now: number) {
  return liveReportOf(
    signalsOf("codex", now, {
      tool: { at: now - 2_000, words: "Editing src/export/account-filter.ts" },
      todo: todoOf(
        [
          "Reproduce the missing archived accounts",
          "Find the filter in the export",
          "Include accounts archived in the period",
          "Update the export tests",
          "Describe the change in docs/export.md",
        ],
        2,
        now,
      ),
    }),
  )
}

function applyChatFixture(
  tasks: TaskDetail[],
  chatFixture: string | null,
  params: URLSearchParams,
): void {
  if (!chatFixture) return
  const task = tasks.find((item) => item.id === DEMO_TASK_ID)
  if (!task) return
  Object.assign(task, {
    ...NO_FACTORY,
    type: "chat",
    stage: "chat",
    gate: null,
    action: null,
    request: "Why does the usage export skip archived accounts?",
    title:
      params.get("chat-long") === "1"
        ? "Investigate why monthly exports omit accounts archived during the reporting period in services/reports/usage-export.ts"
        : "Usage export skips archived accounts",
    files: [
      {
        name: "chat-plan.md",
        exists: true,
        label: "Chat plan",
        kind: "document",
        path: "chat-plan.md",
      },
    ],
    docs: [{ name: "chat-plan.md", label: "Chat plan", exists: true, status: "", approved: false }],
    archived: chatFixture === "archived",
  })
}

export function buildDemoTasks(
  moment: Moment,
  askedMoment: Moment | undefined,
  variant: DemoVariant,
): TaskDetail[] {
  const made = makeTasks(variant).filter(
    (task) => variant.home !== "calm" || !CROWD_TASKS.has(task.id),
  )
  return [
    ...made,
    demoPlanEntry(demoTask(moment)),
    ...(askedMoment === undefined ? [] : momentTasks()),
  ]
}

export function initDemoTasks(
  moment: Moment,
  askedMoment: Moment | undefined,
  variant: DemoVariant,
  params: URLSearchParams,
  chatFixture: string | null,
): TaskDetail[] {
  const tasks = buildDemoTasks(moment, askedMoment, variant)
  applyChatFixture(tasks, chatFixture, params)
  applyReviewOnlyFixture(tasks, params)
  const own = tasks.find((item) => item.id === DEMO_TASK_ID)
  if (own) withApproveChoices(own)
  return tasks
}

export function withTaskAsks(found: TaskDetail, params: URLSearchParams): TaskDetail {
  const copy = clone(found)
  const extra = extraTask(found.id, found.comments)
  if (extra !== null) {
    copy.items = extra.items
    copy.parts = extra.parts
    copy.openItems = openCount(extra.items)
  }
  if (found.id === EXPORT_TASK) {
    copy.items = exportItems(found.comments)
    copy.openItems = openCount(copy.items)
  }
  const busy = params.get("busy")
  if (busy === "session") copy.checkoutBusy = { kind: "session" }
  if (busy === "changes") copy.checkoutBusy = { kind: "changes", count: 14 }
  if (busy === "overlap") copy.checkoutBusy = { kind: "overlap", count: 3 }
  return copy
}

/** The story a new task tells: a Chat tells none, a review reads the example pull request. */
export function storyStarted({ purpose, factory }: RunStart): Story | undefined {
  if (purpose.kind !== "new-task" || purpose.type === "chat") return undefined
  const id = factory?.ref.factoryId
  if (purpose.type === "review" || id === "ql/pr-review-triage") return "review"
  return id === "ql/bugfix" ? "bug" : "payments"
}

export function allocateDemoTask(
  tasks: TaskDetail[],
  folderProjects: Project[],
  request: RunStart,
): string {
  const project = folderProjects.find((row) => row.paths.includes(request.cwd ?? ""))
  if (!project || request.purpose.kind !== "new-task")
    throw new Error("Choose a registered project for this illustrative task.")
  const slug = `demo-${request.idempotencyKey}`
  const id = `${project.id}~${slug}`
  const fresh = demoTask("plan-q")
  tasks.push({
    ...fresh,
    ...(request.purpose.type === "chat"
      ? { ...NO_FACTORY, type: "chat" as const, stage: "chat" as const }
      : request.factory?.ref.factoryId === ON_PAYMENTS.factoryId
        ? ON_PAYMENTS
        : ON_STANDARD),
    id,
    slug,
    title: request.purpose.title ?? request.purpose.request,
    project: project.id,
    projectName: project.name,
    checkout: request.cwd,
    dir: `${request.cwd}/docs/plans/${slug}`,
    answers: request.settings?.answers ?? "app",
    files: taskFiles(project.name, slug, "feature", () => false),
    docs: fresh.docs.map((doc) => ({ ...doc, exists: false })),
    pages: undefined,
    session: null,
    items: [],
    openItems: 0,
    gate: null,
    helpers: [],
    action: null,
    waitingSince: null,
  })
  return id
}
