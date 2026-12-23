// Seed data, types, and HTML page rendering for the demo's lasting artifacts (artifacts.ts).

import type { DraftOn, FoldPage, HistoryEntry, TaskMark } from "../../core/artifact/format.ts"
import type { Project } from "../api.ts"
import { artifactThumb, type ThumbKind } from "./artifact-thumbs.ts"
import { BACKEND_PAGES } from "./backend-artifact.ts"
import { FLAGSHIP_ARTIFACTS } from "./flagship.ts"
import { DEMO_TASK_ID } from "./identity.ts"

export const DAY = 86_400_000

export type Page = { page: string; title: string }

export type DemoLasting = {
  project: string
  name: string
  title: string
  purpose: string
  pages: Page[]
  claudeDesign?: string
  history: HistoryEntry[]
  from?: string
  archivedAt?: number
  deletedAt?: number
  rev?: number
}

export type DemoDraft = {
  project: string
  task: string
  name: string
  title: string
  purpose: string
  pages: Page[]
  draftOn?: DraftOn
  changes: { page: string; status: FoldPage["status"] }[]
}

export type DemoPersonal = { project: string; name: string; title: string; purpose: string }

export type DemoArtifactsOptions = {
  now?: () => number
  markOf: (id: string) => TaskMark | undefined
  projects: () => Project[]
  story?: boolean
}

export type DemoArtifactsStore = {
  now: () => number
  opened: number
  state: { lasting: DemoLasting[]; drafts: DemoDraft[] }
  kept: DemoLasting[]
  personal: DemoPersonal[]
  folded: Set<string>
  moved: Set<string>
  lastSwitchShown: boolean
  options: DemoArtifactsOptions
}

export function stamp(text: string): string {
  let out = ""
  for (let salt = 0; salt < 8; salt += 1) {
    let h = 0x811c9dc5 ^ salt
    for (const ch of `${salt}:${text}`) {
      h ^= ch.charCodeAt(0)
      h = Math.imul(h, 0x01000193) >>> 0
    }
    out += h.toString(16).padStart(8, "0")
  }
  return out
}

const NAME_KIND: Record<string, ThumbKind> = {
  "app-model": "app",
  workflow: "flow",
  website: "site",
  checkout: "form",
  "old-sketch": "app",
  "sso-settings": "settings",
  "tokens-app": "app",
  "receipt-retry": "form",
  "queue-sketch": "flow",
  "billing-admin": "settings",
  "customer-portal": "site",
  "marketing-site": "site",
  "design-system": "app",
}

const PAGE_KIND: Record<string, ThumbKind> = {
  settings: "settings",
  receipt: "form",
  payment: "form",
  pricing: "site",
  "billing-mode": "settings",
  "usage-invoice": "form",
  "plan-limits": "settings",
}

export const thumbFor = (name: string, page = "index.html") =>
  artifactThumb(PAGE_KIND[page.replace(/\.html$/, "")] ?? NAME_KIND[name] ?? "app")

export const SHA = (n: number) => `${(0xa1b2c3d4 + n * 0x01010101).toString(16)}`.slice(-8)
export const commit = (n: number) => `${SHA(n)}0000000000000000000000000000000000`.slice(0, 40)

type KeptSpec = {
  project: string
  name: string
  title: string
  purpose: string
  pages: (string | Page)[]
  ago: number
  subject: string
}

const normalizePages = (pages: (string | Page)[]): Page[] =>
  pages.map((p, i) =>
    typeof p === "string"
      ? {
          page: i === 0 ? "index.html" : `${p.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.html`,
          title: p,
        }
      : p,
  )

function storySeed(now: number) {
  const HOUR = 3_600_000
  let n = 20
  const kept = (spec: KeptSpec): DemoLasting => ({
    project: spec.project,
    name: spec.name,
    title: spec.title,
    purpose: spec.purpose,
    pages: normalizePages(spec.pages),
    history: [
      { sha: commit(n++), at: now - spec.ago, subject: spec.subject },
      {
        sha: commit(n++),
        at: now - spec.ago - 9 * DAY,
        subject: `Keep the ${spec.title.toLowerCase()} as a lasting artifact`,
      },
    ],
  })
  const lasting: DemoLasting[] = [
    kept({
      project: "platform",
      name: "platform-backend",
      title: "Backend",
      purpose:
        "The services behind every API request: what runs where, what each store keeps, who may call what.",
      pages: [
        { page: "index.html", title: "Backend · acme/platform" },
        { page: "data.html", title: "Data and retention" },
      ],
      ago: 3 * HOUR,
      subject: "Add the meter and the usage ledger to the backend",
    }),
    kept({
      project: "platform",
      name: "billing-admin",
      title: "Billing admin",
      purpose:
        "What Finance sees for each account: its billing mode, the invoice it gets, refunds and the audit log.",
      pages: [
        { page: "billing-mode.html", title: "Billing mode" },
        { page: "usage-invoice.html", title: "Usage invoice" },
        "Accounts",
        "Refunds",
        "Audit log",
        "Plans",
      ],
      ago: 2 * DAY,
      subject: "Add the invoice preview to the account page",
    }),
    kept({
      project: "platform",
      name: "customer-portal",
      title: "Customer portal",
      purpose: "What a customer sees of their plan, their use, their limits and their invoices.",
      pages: [
        { page: "plan-limits.html", title: "Plan and limits" },
        "Usage",
        "Invoices",
        "API keys",
      ],
      ago: 5 * DAY,
      subject: "Show API keys per environment",
    }),
    kept({
      project: "platform",
      name: "api-reference",
      title: "API reference",
      purpose:
        "Every public endpoint with its request, its answer and its errors, generated from the gateway's routes.",
      pages: [
        "Overview",
        "Authentication",
        "Accounts",
        "Usage",
        "Limits",
        "Invoices",
        "Webhooks",
        "Errors",
        "Rate limits",
        "Pagination",
        "Idempotency",
        "Changelog",
        "SDKs",
        "Events",
        "Plans",
        "Keys",
        "Regions",
        "Status",
      ],
      ago: 7 * HOUR,
      subject: "Document the usage and limits endpoints",
    }),
    kept({
      project: "platform",
      name: "gateway-runbook",
      title: "Gateway runbook",
      purpose: "What on-call does when the gateway slows down, a region fails or Kafka lags.",
      pages: ["Overview", "Slow requests", "Region failover", "Kafka lag", "Rollback"],
      ago: 4 * DAY,
      subject: "Add the Kafka lag steps",
    }),
    kept({
      project: "platform",
      name: "usage-launch",
      title: "Usage billing launch",
      purpose: "Who is moved when, what Finance checks first, and how a customer is told.",
      pages: ["Timeline", "Finance checklist", "Customer e-mails"],
      ago: 26 * HOUR,
      subject: "Move the first accounts to 1 November",
    }),
    kept({
      project: "platform",
      name: "onboarding-emails",
      title: "Onboarding e-mails",
      purpose: "The seven e-mails a new account gets in its first month.",
      pages: [
        "Welcome",
        "First key",
        "First request",
        "Invite the team",
        "Usage report",
        "Limits",
        "Upgrade",
      ],
      ago: 8 * DAY,
      subject: "Shorten the first-key e-mail",
    }),
    kept({
      project: "platform",
      name: "status-page",
      title: "Status page",
      purpose: "What customers see during an incident, per region and per service.",
      pages: ["Status", "Incident"],
      ago: 11 * DAY,
      subject: "Add the per-region view",
    }),
    kept({
      project: "platform",
      name: "admin-search",
      title: "Admin search",
      purpose: "Finding an account by name, key, invoice or request id.",
      pages: ["Search", "Results", "Account card"],
      ago: 13 * DAY,
      subject: "Search by request id",
    }),
    kept({
      project: "platform",
      name: "partner-portal",
      title: "Partner portal",
      purpose: "What resellers see of the accounts they manage.",
      pages: ["Accounts", "Payouts"],
      ago: 16 * DAY,
      subject: "Draw the payouts page",
    }),
    kept({
      project: "pay",
      name: "checkout",
      title: "Checkout",
      purpose: "The payment form, its receipt and the retry screen.",
      pages: [
        { page: "index.html", title: "Payment" },
        { page: "receipt.html", title: "Receipt" },
        "Retry",
      ],
      ago: 5 * DAY,
      subject: "Add the retry screen",
    }),
    kept({
      project: "pay",
      name: "payouts-dashboard",
      title: "Payouts dashboard",
      purpose: "Balances, payouts and the reconciliation report.",
      pages: ["Balances", "Payouts", "Reconciliation", "Exports"],
      ago: 3 * DAY,
      subject: "Add the reconciliation report",
    }),
    kept({
      project: "pay",
      name: "dunning-emails",
      title: "Dunning e-mails",
      purpose: "The reminders a failed payment sends, in order.",
      pages: ["First reminder", "Second reminder", "Last notice", "Paused", "Recovered"],
      ago: 9 * DAY,
      subject: "Soften the last notice",
    }),
    kept({
      project: "web",
      name: "design-system",
      title: "Design system",
      purpose: "Colours, type and the shared components, light and dark.",
      pages: [
        "Components",
        "Colours",
        "Type",
        "Buttons",
        "Forms",
        "Tables",
        "Charts",
        "Usage bar",
        "Empty states",
        "Icons",
        "Spacing",
        "Motion",
        "Dark theme",
        "Tokens",
        "Layout",
        "Dialogs",
        "Menus",
        "Toasts",
        "Badges",
        "Cards",
        "Navigation",
        "Tabs",
        "Avatars",
        "Code",
      ],
      ago: 30 * HOUR,
      subject: "Add the usage bar component",
    }),
    kept({
      project: "web",
      name: "marketing-site",
      title: "Marketing site",
      purpose: "Home, pricing and the product pages, as visitors see them.",
      pages: [
        { page: "index.html", title: "Home" },
        { page: "pricing.html", title: "Pricing" },
        "Usage billing",
        "Customers",
        "Security",
        "Changelog",
        "Contact",
        "About",
        "Careers",
        "Press",
        "Legal",
        "Status",
      ],
      ago: 6 * DAY,
      subject: "Add the usage tiers to pricing",
    }),
    kept({
      project: "web",
      name: "docs-site",
      title: "Docs",
      purpose: "The getting-started guide and the concepts, with screenshots.",
      pages: [
        "Getting started",
        "Keys",
        "Usage",
        "Limits",
        "Invoices",
        "Webhooks",
        "SDKs",
        "Errors",
        "Glossary",
      ],
      ago: 2 * DAY,
      subject: "Explain usage windows",
    }),
  ]
  const drafts: DemoDraft[] = [
    {
      project: "platform",
      task: DEMO_TASK_ID,
      name: "billing-admin-usage",
      title: "Billing admin with usage",
      purpose: "The billing-mode switch and the invoice with usage lines.",
      pages: [
        { page: "billing-mode.html", title: "Billing mode" },
        { page: "usage-invoice.html", title: "Usage invoice" },
      ],
      draftOn: { artifact: "billing-admin", project: "platform" },
      changes: [
        { page: "billing-mode.html", status: "changed" },
        { page: "usage-invoice.html", status: "changed" },
      ],
    },
    {
      project: "platform",
      task: DEMO_TASK_ID,
      name: "portal-limits",
      title: "Plan and limits with usage",
      purpose: "Use against the limits, and the alerts at 80 % and 100 %.",
      pages: [{ page: "plan-limits.html", title: "Plan and limits" }],
      draftOn: { artifact: "customer-portal", project: "platform", page: "plan-limits.html" },
      changes: [{ page: "plan-limits.html", status: "changed" }],
    },
  ]
  return { lasting, drafts }
}

const STORY_PAGES: Record<string, () => string> = {
  "billing-admin/billing-mode.html": FLAGSHIP_ARTIFACTS[
    "artifacts/billing-mode.html"
  ] as () => string,
  "billing-admin/usage-invoice.html": FLAGSHIP_ARTIFACTS[
    "artifacts/usage-invoice.html"
  ] as () => string,
  "customer-portal/plan-limits.html": FLAGSHIP_ARTIFACTS[
    "artifacts/plan-limits.html"
  ] as () => string,
  "platform-backend/index.html": () => BACKEND_PAGES["index.html"] as string,
  "platform-backend/data.html": () => BACKEND_PAGES["data.html"] as string,
}

const AUDIT_ROW = "Every switch is audited: who, when and why.</span></div>"
const LAST_SWITCH =
  '<div class="last" id="last-switch"><b class="av g">NT</b><span><b>Last switch</b> · none yet, this account has always been on seats</span></div>'

export function storyPage(artifact: string, page: string, changed: boolean): string | null {
  const html = STORY_PAGES[`${artifact}/${page}`]?.()
  if (html === undefined) return null
  return page === "billing-mode.html" && changed
    ? html.replace(AUDIT_ROW, `${AUDIT_ROW}${LAST_SWITCH}`)
    : html
}

type SimpleLastingSpec = {
  project: string
  name: string
  title: string
  purpose: string
  claudeDesign?: string
  pages: Page[]
  history: { shaIndex: number; daysAgo: number; subject: string }[]
}

function simpleLasting(spec: SimpleLastingSpec, now: number): DemoLasting {
  return {
    project: spec.project,
    name: spec.name,
    title: spec.title,
    purpose: spec.purpose,
    ...(spec.claudeDesign ? { claudeDesign: spec.claudeDesign } : {}),
    pages: spec.pages,
    history: spec.history.map((h) => ({
      sha: commit(h.shaIndex),
      at: now - h.daysAgo * DAY,
      subject: h.subject,
    })),
  }
}

export function seedDemoArtifacts(now: number, story = false) {
  if (story) return storySeed(now)
  const lasting: DemoLasting[] = [
    {
      project: "web",
      name: "app-model",
      title: "App Model",
      purpose: "Every screen of the App, light and dark, desktop and phone.",
      claudeDesign: "https://claude.ai/design/p/demo-app-model",
      pages: [
        { page: "index.html", title: "Home" },
        { page: "settings.html", title: "Settings" },
        { page: "verify.html", title: "Verify" },
      ],
      history: [
        {
          sha: commit(1),
          at: now - DAY,
          subject: "artifact: fold review into app-model (Rate-limit the export API)",
          task: { id: "export", title: "Rate-limit the export API" },
        },
        {
          sha: commit(2),
          at: now - 4 * DAY,
          subject: "artifact: fold home into app-model (Legacy CSV importer)",
          task: { id: "importer", title: "Legacy CSV importer" },
        },
        { sha: commit(3), at: now - 9 * DAY, subject: "Keep the App Model as a lasting artifact" },
      ],
    },
    simpleLasting(
      {
        project: "web",
        name: "workflow",
        title: "Workflow",
        purpose: "The three steps and what the person does at each.",
        claudeDesign: "https://claude.ai/design/p/demo-workflow",
        pages: [{ page: "index.html", title: "Workflow" }],
        history: [{ shaIndex: 4, daysAgo: 3, subject: "Describe the Verify step" }],
      },
      now,
    ),
    simpleLasting(
      {
        project: "web",
        name: "website",
        title: "Website",
        purpose: "Home, pricing, the docs entry and the tour.",
        pages: [
          { page: "index.html", title: "Home" },
          { page: "pricing.html", title: "Pricing" },
        ],
        history: [{ shaIndex: 5, daysAgo: 6, subject: "Add the pricing page" }],
      },
      now,
    ),
    simpleLasting(
      {
        project: "pay",
        name: "checkout",
        title: "Checkout",
        purpose: "The payment form and its receipt.",
        pages: [
          { page: "index.html", title: "Payment" },
          { page: "receipt.html", title: "Receipt" },
        ],
        history: [{ shaIndex: 6, daysAgo: 5, subject: "Keep the checkout as a lasting artifact" }],
      },
      now,
    ),
  ]
  const drafts: DemoDraft[] = [
    {
      project: "web",
      task: "sso",
      name: "sso-settings",
      title: "Settings with groups",
      purpose: "A group column on the settings page.",
      pages: [{ page: "settings.html", title: "Settings with groups" }],
      draftOn: { artifact: "app-model", project: "web", page: "settings.html" },
      changes: [{ page: "settings.html", status: "changed" }],
    },
    {
      project: "web",
      task: "tokens",
      name: "tokens-app",
      title: "Tokens in the App",
      purpose: "Home and Settings with the synced tokens.",
      pages: [
        { page: "index.html", title: "Home with tokens" },
        { page: "settings.html", title: "Settings with tokens" },
      ],
      draftOn: { artifact: "app-model", project: "web" },
      changes: [
        { page: "index.html", status: "changed" },
        { page: "settings.html", status: "changed" },
      ],
    },
    {
      project: "pay",
      task: "queue",
      name: "receipt-retry",
      title: "Receipt with a retry",
      purpose: "A retry line on the receipt.",
      pages: [{ page: "receipt.html", title: "Receipt with a retry" }],
      draftOn: { artifact: "checkout", project: "pay", page: "receipt.html" },
      changes: [{ page: "receipt.html", status: "changed" }],
    },
    {
      project: "pay",
      task: "queue",
      name: "queue-sketch",
      title: "Queue overview",
      purpose: "A sketch of the queue, not part of a lasting artifact yet.",
      pages: [{ page: "index.html", title: "Queue overview" }],
      changes: [],
    },
  ]
  return { lasting, drafts }
}

export function seedPersonalArtifacts(story?: boolean): DemoPersonal[] {
  return story
    ? [
        {
          project: "platform",
          name: "incident-review",
          title: "Incident review · 3 October",
          purpose:
            "What slowed the gateway for 14 minutes, and the three changes since. A draft, only for me so far.",
        },
        {
          project: "platform",
          name: "pricing-experiments",
          title: "Pricing experiments",
          purpose: "Three ways to price the Growth tier, side by side, before Finance sees them.",
        },
      ]
    : [
        {
          project: "web",
          name: "old-sketch",
          title: "Old sketch",
          purpose: "An early sketch, kept only on this computer.",
        },
      ]
}

const esc = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

export function pageHtml(
  artifact: string,
  title: string,
  page: string,
  pages: Page[],
  draft: boolean,
) {
  const links = pages
    .filter((p) => p.page !== page)
    .map((p) => `<a href="${p.page}">${esc(p.title)}</a>`)
    .join(" · ")
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta name="description" content="${esc(artifact)}, ${esc(title)}"><meta name="viewport" content="width=900">
<style>
:root{color-scheme:light dark;--bg:#fbfaf8;--ink:#1f1d1a;--dim:#6f6a62;--line:#e3dfd8;--accent:#2f5fd0;--soft:#e8eefb}
@media (prefers-color-scheme:dark){:root{--bg:#1b1a18;--ink:#efece6;--dim:#a39d92;--line:#33302b;--accent:#8fb0ff;--soft:#242b3d}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--ink)}
header{display:flex;gap:16px;align-items:center;padding:14px 28px;border-bottom:1px solid var(--line)}
header b{font-size:16px}header nav{margin-left:auto;font-size:13px;color:var(--dim)}a{color:var(--accent)}
main{padding:28px;max-width:760px}h1{font-size:24px;margin:0 0 6px}p{color:var(--dim);margin:0 0 18px}
.card{border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin:0 0 14px}
button{font:inherit;padding:7px 14px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer}
button.on{background:var(--soft);border-color:var(--accent)}.row{display:flex;gap:10px;align-items:center}
.note{background:var(--soft);border-radius:8px;padding:8px 12px;font-size:13px;margin:0 0 14px}
</style></head><body>
<header><b>${esc(artifact)}</b><nav>${links || "&nbsp;"}</nav></header>
<main>
<h1>${esc(title)}</h1><p>${esc(page)}${draft ? " · a draft" : ""}</p>
${draft ? '<div class="note" id="draft" data-screen-label="Draft">This page is a draft. The task changes it; the artifact keeps the last folded version.</div>' : ""}
<section class="card" id="count" data-screen-label="1 Counter"><div class="row"><button id="plus" type="button">Add one</button><span>Clicked <b id="n">0</b> times</span></div></section>
<section class="card" id="switch" data-screen-label="2 Switch"><div class="row"><button id="mode" type="button" aria-pressed="false">Notifications off</button></div></section>
</main>
<script>
var n=0,on=false;
document.getElementById("plus").addEventListener("click",function(){n++;document.getElementById("n").textContent=String(n)});
document.getElementById("mode").addEventListener("click",function(){on=!on;this.textContent="Notifications "+(on?"on":"off");this.classList.toggle("on",on);this.setAttribute("aria-pressed",String(on))});
</script></body></html>`
}
