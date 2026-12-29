// Document, walkthrough, evidence, and chat-promotion helpers for the demo API (api-task-routes.ts).

import { CHECKS_RECORD, taskFiles } from "../../core/docs/names.ts"
import type { Walkthrough } from "../../core/review/walkthrough.ts"
import type { Api, TaskDetail } from "../api.ts"
import { clone, pageText } from "./api-config.ts"
import { boardPlan } from "./board-plans.ts"
import { chatWalkthrough } from "./chat-changes.ts"
import {
  EARLIER_DOCS,
  EARLIER_TASK,
  PRODUCT_TASK,
  productDocument,
  productSections,
} from "./fixtures.ts"
import { flagshipEvidenceText, refusedExportSvg } from "./pictures.ts"
import { recordedScreen } from "./recorded-screens.ts"
import { reviewFindings } from "./review-only.ts"
import {
  exportFixWalkthrough,
  invoiceDatesWalkthrough,
  usageExportWalkthrough,
} from "./small-changes.ts"
import { tellsBilling, tellsBug } from "./story-place.ts"
import { TASK_FILES } from "./task/documents.ts"
import { IMPLEMENT_CHECKS, writtenFiles } from "./task/implement.ts"
import { DEMO_TASK_ID, demoTask, taskSections } from "./task/index.ts"
import { isSmallChange } from "./task/light.ts"
import { planText } from "./task/plan.ts"
import { demoWalkthrough } from "./task/walkthrough.ts"
import { taskWalkthrough } from "./walkthrough.ts"

export function walkthroughFor(id: string, chatFixture: string | null) {
  if (!tellsBilling(id)) return taskWalkthrough(id)
  return chatFixture ? chatWalkthrough() : demoWalkthrough()
}

/** The files a change has by now: none while planning, those written so far while it is built, then all of them. */
function soFar(task: TaskDetail, walk: Walkthrough, written: number): Walkthrough {
  if (task.stage !== "plan" && task.stage !== "implement") return walk
  return { files: task.stage === "plan" ? [] : walk.files.slice(0, written) }
}

export function readTaskWalkthrough(task: TaskDetail, chatFixture: string | null) {
  if (task.type === "review" && !chatFixture)
    return {
      ...usageExportWalkthrough(),
      findings: reviewFindings(task.reviewOnly?.record ?? null),
    }
  if (tellsBug(task.id)) return soFar(task, exportFixWalkthrough(), 2)
  if (isSmallChange(task) && !chatFixture) return soFar(task, invoiceDatesWalkthrough(), 2)
  const walk = walkthroughFor(task.id, chatFixture)
  if (walk === null) throw new Error("The demo has no walkthrough for this task")
  const copy = structuredClone(tellsBilling(task.id) ? soFar(task, walk, writtenFiles(task)) : walk)
  if (task.findings) copy.findings = structuredClone(task.findings)
  return copy
}

export function promoteDemoChat(
  task: TaskDetail,
  type: Parameters<Api["promoteChat"]>[1],
  chatFixture: string | null,
  onChange: () => void,
) {
  if (task.stage !== "chat") throw new Error("This task is no longer a Chat.")
  if (chatFixture === "helpers")
    throw new Error("An agent is still working here: let it finish or stop it first")
  const promoted = demoTask("plan-q")
  Object.assign(task, {
    ...promoted,
    id: task.id,
    project: task.project,
    projectName: task.projectName,
    slug: task.slug,
    title: task.title,
    request: task.request,
    dir: task.dir,
    created: task.created,
    branch: task.branch,
    checkout: task.checkout,
    session: task.session,
    stage: "plan",
    type,
    docs: promoted.docs,
    pages: promoted.pages,
    files: taskFiles(task.projectName, task.slug, type, (role) => role === "plan"),
  })
  onChange()
  return { task: clone(task), then_do: "Plan" }
}

export function readTaskSections(task: TaskDetail, id: string, name: string) {
  const text = pageText(task, name, tellsBilling(id))
  const found =
    id === PRODUCT_TASK
      ? productSections(name)
      : text === undefined
        ? undefined
        : taskSections(name, text)
  if (found === undefined) throw new Error(`${name} does not exist yet`)
  return found
}

export function readPlanRevisions(task: TaskDetail, id: string) {
  if (!tellsBilling(id) || pageText(task, TASK_FILES.plan, true) !== planText(true))
    return { current: 1, count: 1, previous: null }
  const prevMd = planText(false)
  return {
    current: 2,
    count: 2,
    previous: { n: 1, at: Date.now() - 25 * 60_000, label: "plan", markdown: prevMd },
  }
}

function resolveDocMarkdown(known: TaskDetail, id: string, name: string): string | undefined {
  if (id === PRODUCT_TASK) return productDocument(name)
  if (id === EARLIER_TASK) return EARLIER_DOCS[name]
  if (known.files.some((f) => f.name === name && !f.exists)) return undefined
  return pageText(known, name, tellsBilling(id))
}

export function readTaskDoc(
  known: TaskDetail,
  id: string,
  name: string,
  chatFixture: string | null,
) {
  const plan = name === "chat-plan.md" ? boardPlan(id) : undefined
  if (plan) return { name, markdown: plan.markdown, validation: { valid: true, errors: [] } }
  if (chatFixture && id === DEMO_TASK_ID && ["chat-plan.md", "chat-slices.md"].includes(name)) {
    return {
      name,
      markdown: `# ${name === "chat-plan.md" ? "Usage export plan" : "Chat notes"}\n\nInclude accounts archived during the reporting period.\n\n1. Reproduce the missing accounts.\n2. Preserve period boundaries.\n3. Verify the exported rows.`,
      validation: { valid: true, errors: [] },
    }
  }
  const markdown = resolveDocMarkdown(known, id, name)
  if (markdown === undefined) throw new Error(`${name} does not exist yet`)
  return { name, markdown, validation: { valid: true, errors: [] } }
}

export async function readTaskEvidence(id: string, name: string) {
  const screen = await recordedScreen(name)
  if (screen !== undefined)
    return {
      name,
      kind: "image" as const,
      type: "image/webp",
      base64: screen.slice(screen.indexOf(",") + 1),
    }
  if (!tellsBilling(id) && !name.startsWith("records/"))
    return { name, kind: "image" as const, type: "image/svg+xml", base64: btoa(refusedExportSvg()) }
  return { name, kind: "text" as const, text: flagshipEvidenceText(name.split("/").at(-1) ?? name) }
}

export function readTaskRecord(task: TaskDetail, path: string): string {
  if (path === CHECKS_RECORD && task.records?.includes("checks.md")) return IMPLEMENT_CHECKS
  return flagshipEvidenceText(path.split("/").pop() ?? path)
}

export function rejectDemoReviewSource(
  id: string,
  path: string,
  chatFixture: string | null,
): never {
  const walk = walkthroughFor(id, chatFixture)
  if (!walk?.files.some((file) => file.path === path))
    throw new Error("That file is not part of this illustrative change.")
  throw new Error(
    "This demo supplies changed hunks, not complete source at a verified revision. Read the diff instead.",
  )
}
