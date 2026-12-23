// The scenes of the website's pictures, their projects and the documents of the two that show other work (website-gallery.ts).

import type { ProjectLooks } from "../../core/project-look.ts"
import { type Moment, TASK_FILES } from "./task/index.ts"

export const WEBSITE_SCENES = [
  "plan-questions",
  "plan",
  "implement-start",
  "implement",
  "verify-checking",
  "verify",
  "pull-request",
  "artifact",
  "team",
  "home",
  "setup",
  "memory",
  "artifacts",
  "artifacts-open",
] as const
export type WebsiteScene = (typeof WEBSITE_SCENES)[number]

export const MOMENT: Record<WebsiteScene, Moment> = {
  "plan-questions": "plan-q",
  plan: "plan-approve",
  "implement-start": "impl-start",
  implement: "now",
  "verify-checking": "verify-checking",
  verify: "verify",
  "pull-request": "pr-open",
  artifact: "plan-approve",
  team: "plan-approve",
  home: "plan-approve",
  setup: "plan-approve",
  memory: "plan-approve",
  artifacts: "plan-approve",
  "artifacts-open": "plan-approve",
}

export const websiteScene = (search: string) =>
  WEBSITE_SCENES.find((scene) => scene === new URLSearchParams(search).get("gallery"))
export const websiteMoment = (scene: WebsiteScene | undefined) =>
  scene === undefined ? undefined : MOMENT[scene]

export const BILLING = { id: "pay", name: "acme/billing" }
export const NOTIFICATIONS = { id: "cli", name: "acme/notifications" }
export const IDENTITY = { id: "web", name: "acme/identity" }
export const JOBS = { id: "platform", name: "acme/jobs" }
export const WORLD = [BILLING, NOTIFICATIONS, IDENTITY, JOBS]

export const RENAMED: [string, string][] = [
  ["acme/payments", BILLING.name],
  ["tools/cli", NOTIFICATIONS.name],
  ["acme/web", IDENTITY.name],
  ["acme/platform", JOBS.name],
  ["Queue migration", "Retry failed receipts"],
  ["Webhook retries", "Customer quiet hours"],
  ["Fix: pager skips the last page", "Digest skips a page"],
  ["Orders keep their place", "Ordered job delivery"],
]

export const DEMO_NAMES = ["acme/payments", "tools/cli", "acme/web", "acme/platform"]

export const WEBSITE_LOOKS: ProjectLooks = {
  order: [BILLING.id, NOTIFICATIONS.id, IDENTITY.id, JOBS.id],
  projects: {
    [BILLING.id]: { label: "billing", artifacts: ["web:workflow"] },
    [NOTIFICATIONS.id]: { label: "notifications" },
    [IDENTITY.id]: { label: "identity" },
    [JOBS.id]: { label: "jobs" },
  },
}

export const websiteLooks = (scene: WebsiteScene | undefined): ProjectLooks =>
  scene === "artifacts" || scene === "artifacts-open"
    ? {
        ...WEBSITE_LOOKS,
        order: [IDENTITY.id, ...WEBSITE_LOOKS.order.filter((id) => id !== IDENTITY.id)],
      }
    : WEBSITE_LOOKS

export const WEBSITE_FOLDED = [IDENTITY.id]

export const HOMES: Record<string, string | null> = {
  queue: BILLING.id,
  invoice: BILLING.id,
  export: null,
  webhook: NOTIFICATIONS.id,
  pager: NOTIFICATIONS.id,
  reindex: null,
  sso: IDENTITY.id,
  tokens: IDENTITY.id,
  audit: IDENTITY.id,
  "retry-audit": JOBS.id,
  "product-brief": JOBS.id,
  importer: JOBS.id,
}

export const projectOfWorld = (id: string) => WORLD.find((project) => project.id === id)

export const EXAMPLE = {
  artifact: {
    title: "Review the queue migration console",
    slug: "queue-console",
    project: JOBS.id,
    name: JOBS.name,
  },
  "plan-questions": {
    title: "Deliver webhooks reliably",
    slug: "webhook-delivery",
    project: NOTIFICATIONS.id,
    name: NOTIFICATIONS.name,
  },
} as const

const EXAMPLE_DOCS: Partial<Record<WebsiteScene, string>> = {
  artifact:
    "# Queue migration console: move job types safely\n\n## Summary\n\nOperators move each job type to the new queue client after its parity check passes, and roll it back in one click. The console shows rollout progress, live numbers and why a job type is locked.\n\n## Interface\n\nOpen the queue-console artifact, try Move and Roll back, and comment before the build.\n",
  "plan-questions":
    "# Deliver webhooks reliably\n\n## Summary\n\nA durable retry queue, signed delivery attempts and an audit trail for failed webhooks, within the provider's rate limit and each customer's quiet hours.\n\n## Problem\n\nAn outage drops events today, and a retry can send the same event twice.\n\n## Done means\n\n- A provider outage keeps every event in the queue.\n- Retries preserve the delivery ID and signature.\n- Five failed attempts move an event to the dead-letter queue.\n- A replay is visible in the customer's delivery history.\n\n## Scope\n\nDurable queue, backoff policy, provider rate limits, signing and customer history.\n",
}

/** The document of a scene that shows other work than the usage-billing task; that one brings its own. */
export const documentsFor = (scene: WebsiteScene): Record<string, string> => {
  const text = EXAMPLE_DOCS[scene]
  return text === undefined ? {} : { [TASK_FILES.plan]: text }
}
