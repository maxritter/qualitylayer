// The open task of each website picture (website-gallery.ts): the demo's usage-billing task as it is, with its
// drawn pages, except for the two scenes that show other work.

import { STEPS } from "../../core/docs/names.ts"
import type { TaskDetail } from "../api.ts"
import { demoTask, TASK_FILES } from "./task/index.ts"
import { stepPage } from "./task/page.ts"
import {
  BILLING,
  documentsFor,
  EXAMPLE,
  MOMENT,
  type WebsiteScene,
} from "./website-gallery-data.ts"

const GALLERY_ARTIFACT_COMMENTS: TaskDetail["comments"] = [
  {
    id: "dc1",
    doc: "artifacts/queue-console.html",
    quote: "",
    remark: "Say what rollback under 30 s means for jobs already running.",
    created: Date.UTC(2026, 9, 10, 11),
    spot: { x: 472, y: 232 },
    answer: "Running jobs finish on the client that took them; the line now says so.",
    answered: Date.UTC(2026, 9, 10, 11) + 20 * 60_000,
  },
  {
    id: "dc2",
    doc: "artifacts/queue-console.html",
    quote: "",
    remark: "Ask before moving webhook.deliver while its parity check runs.",
    created: Date.UTC(2026, 9, 10, 11) + 5 * 60_000,
    spot: { x: 352, y: 172 },
  },
  {
    id: "dc3",
    doc: "artifacts/queue-console.html",
    quote: "",
    remark: "Show the jobs behind this dead-letter count.",
    created: Date.UTC(2026, 9, 10, 11) + 9 * 60_000,
    spot: { x: 430, y: 462 },
  },
]

const GALLERY_QUESTIONS = [
  "How many failed attempts before an event stops retrying?",
  "What should happen during a provider outage?",
  "Should retries respect the customer's quiet hours?",
  "Who can replay an event from the dead-letter queue?",
]

function applyGalleryTurnState(task: TaskDetail, scene: WebsiteScene): void {
  if (scene === "plan-questions" && task.batch && task.question) {
    task.batch = {
      ...task.batch,
      title: "Delivery and retries",
      ahead: "Four decisions before the Plan is written",
      members: task.batch.members.map((member, index) => ({
        ...member,
        text: GALLERY_QUESTIONS[index] ?? member.text,
      })),
    }
    task.question = {
      ...task.question,
      question: "How many failed attempts before an event stops retrying?",
      why: "Transient outages need another attempt. A permanent failure must not fill the queue forever, and the customer needs a clear delivery history.",
      choices: [
        { label: "Five attempts, then the dead-letter queue" },
        { label: "Three attempts, then stop" },
        { label: "Keep retrying until it succeeds" },
      ],
      recommended: 0,
    }
    return
  }
  task.batch = null
  task.question = null
  task.answeredQuestions = []
}

/** The usage-billing task in the pictures' own project. */
const billingTask = (scene: WebsiteScene): TaskDetail => ({
  ...demoTask(MOMENT[scene]),
  project: BILLING.id,
  projectName: BILLING.name,
  dir: `/workspace/${BILLING.name}/docs/plans/usage-based-billing`,
})

export function websiteTask(scene: WebsiteScene): TaskDetail {
  const example = scene in EXAMPLE ? EXAMPLE[scene as keyof typeof EXAMPLE] : undefined
  if (example === undefined) return billingTask(scene)
  const documents = documentsFor(scene)
  const task: TaskDetail = {
    ...billingTask(scene),
    title: example.title,
    slug: example.slug,
    project: example.project,
    projectName: example.name,
    dir: `/workspace/${example.name}/docs/plans/${example.slug}`,
    branch: `feat/${example.slug}`,
    helpers: [],
    comments: scene === "artifact" ? structuredClone(GALLERY_ARTIFACT_COMMENTS) : [],
    events: [],
    // This work has a document and no drawn page.
    stops: undefined,
    pages: STEPS.map((step) => stepPage(step, documents[TASK_FILES[step]] ?? null)),
  }
  applyGalleryTurnState(task, scene)
  return task
}
