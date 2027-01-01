// Seed data and pagination helpers for the demo's Memory API (memory.ts).

import {
  ANSWER_TAG,
  type MemoryPage,
  type MemoryPreview,
  type MemoryProject,
  type MemoryRecordView,
  type MemorySource,
  PERSONAL_PROJECT,
} from "../../memory-contracts.ts"

const NAMES = [
  ["pay", "acme/payments"],
  ["web", "acme/web"],
  ["cli", "tools/cli"],
  ["platform", "acme/platform"],
] as const

const LESSONS = [
  [
    "Keep payment retries idempotent",
    "Reuse the payment attempt key when a request is retried. A fresh key can capture the payment twice.",
  ],
  [
    "Bound the database lock timeout",
    "Keep a short lock timeout during migrations and retry the migration after busy transactions finish.",
  ],
  [
    "Preserve audit filters in the address",
    "Store the actor and date range in the URL so copied links show the same audit entries.",
  ],
  [
    "Back off webhook delivery",
    "Retry temporary webhook failures with bounded backoff and keep the original event identifier.",
  ],
  [
    "Validate configuration before saving",
    "Show invalid configuration values beside the field and retain the last saved configuration.",
  ],
  [
    "Keep browser previews isolated",
    "Serve shared previews in a sandboxed frame and disable navigation and executable content.",
  ],
  [
    "Handle a cancelled export",
    "Release temporary export files when the request is cancelled, including failures before the response starts.",
  ],
  [
    "Check phone layouts with long names",
    "Use realistic long project and task names when checking narrow layouts and keyboard focus.",
  ],
] as const

/** Where each lesson came from, in LESSONS order: the task that taught it, its check and its file. */
const EVIDENCE = [
  ["2026-09-03-payment-retries", "tests/payments/retry.test.ts", "services/payments/src/retry.ts"],
  ["2026-09-08-migration-locks", "tests/db/migrate-lock.test.ts", "db/migrate.ts"],
  [
    "2026-09-15-audit-filters",
    "tests/admin/audit-filters.test.ts",
    "apps/admin/src/audit/filters.ts",
  ],
  [
    "2026-09-22-webhook-retries",
    "tests/webhooks/backoff.test.ts",
    "services/webhooks/src/deliver.ts",
  ],
  [
    "2026-09-29-config-validation",
    "tests/settings/config.test.ts",
    "apps/web/src/settings/config.ts",
  ],
  [
    "2026-10-02-preview-sandbox",
    "tests/previews/sandbox.test.ts",
    "apps/web/src/previews/frame.ts",
  ],
  ["2026-10-06-export-cancel", "tests/exports/cancel.test.ts", "services/exports/src/stream.ts"],
  [
    "2026-10-09-phone-layouts",
    "tests/web/narrow-layout.test.ts",
    "apps/web/src/layout/sidebar.tsx",
  ],
] as const

const STORY_NAMES = [
  ["platform", "acme/platform"],
  ["pay", "acme/payments"],
  ["web", "website"],
] as const

const STORY_LESSONS = [
  [
    "Ask the bank before charging again",
    "A charge without an answer may still have gone through. Save its key with the order first, then ask the bank about that key. Charge again only when nothing was paid.",
  ],
  ...LESSONS,
] as const

const STORY_EVIDENCE = [
  [
    "2026-12-02-no-double-charges",
    "tests/payments/ask-bank.test.ts",
    "services/payments/src/ask-bank.ts",
  ],
  ...EVIDENCE,
] as const

export function pageOf<T>(items: T[], cursor?: string, limit = 20): MemoryPage<T> {
  const offset = Math.max(0, Number(cursor) || 0)
  const size = Math.max(1, Math.min(20, limit))
  return {
    items: structuredClone(items.slice(offset, offset + size)),
    total: items.length,
    next: offset + size < items.length ? String(offset + size) : null,
  }
}

export function previewOf(record: MemoryRecordView): MemoryPreview {
  const { content, ...metadata } = record
  return { ...metadata, preview: content.slice(0, 180), pinned: record.pinned === true }
}

function sourceFor(index: number, story: boolean): MemorySource {
  if (!story && (index === 1 || index === 3)) return "pilot"
  if (index === 6) return "manual"
  if (index === 4) return "session"
  return index % 7 === 0 ? "repository" : "task"
}

export function seedDemoProjects(story: boolean): MemoryProject[] {
  const names: readonly (readonly [string, string])[] = story ? STORY_NAMES : NAMES
  return Array.from({ length: story ? names.length : 64 }, (_, index) => {
    const named = names[index]
    const id = named?.[0] ?? `service-${String(index + 1).padStart(2, "0")}`
    return {
      id,
      name: named?.[1] ?? `acme/service-${String(index + 1).padStart(2, "0")}`,
      root: `/demo/${id}`,
      sharing: false,
      count: 0,
      git: true,
    }
  })
}

function ownRecord(id: string, patch: Partial<MemoryRecordView>): MemoryRecordView {
  return {
    schema: 1,
    id,
    project: "platform",
    origin: "demo-device",
    revision: 1,
    kind: "preference",
    title: "",
    content: "",
    tags: [],
    files: [],
    source: "session",
    evidence: null,
    visibility: "private",
    state: "active",
    pinned: false,
    createdAt: 1792000000000,
    updatedAt: 1792000000000,
    ...patch,
  }
}

function extraPersonalRecords(): MemoryRecordView[] {
  return [
    ownRecord("demo-yours-1", {
      project: PERSONAL_PROJECT,
      title: "Lead every segmented option with an icon",
      content:
        "Put an icon before every label in a segmented control, because text-only segments read as plain buttons.",
    }),
    ownRecord("demo-yours-2", {
      project: PERSONAL_PROJECT,
      title: "Answer in plain words",
      content: "Say what changed in plain words first; keep file names and jargon for later.",
    }),
    ownRecord("demo-answer-1", {
      title: "Should the export include archived invoices?",
      content:
        "Should the export include archived invoices? Decided with you: no, only open and paid ones.",
      kind: "decision",
      source: "task",
      tags: [ANSWER_TAG],
      evidence: {
        task: "activity-report-export",
        commit: null,
        checks: [],
        recordedAt: 1792000000000,
      },
    }),
    ownRecord("demo-retired-1", {
      title: "Read exchange rates once per invoice",
      content:
        "Read the exchange rate once when the invoice opens, because rates read per line made one invoice add up two ways.",
      kind: "pattern",
      source: "task",
      visibility: "project",
      files: ["services/invoicing/src/currency.ts"],
      evidence: {
        task: "customer-currency",
        commit: null,
        checks: ["tests/invoicing/currency.test.ts"],
        recordedAt: 1791446400000,
      },
      state: "retired",
      retired: {
        reason:
          "its files changed in 6 commits since it was last checked on 14 July, and no agent has used it for 90 days",
        by: "qualitylayer",
        at: 1792000000000,
      },
    }),
  ]
}

type SeedSet = {
  names: readonly (readonly [string, string])[]
  lessons: readonly (readonly [string, string])[]
  evidenceOf: readonly (readonly [string, string, string])[]
}

function buildLessonRecord(
  index: number,
  mode: string,
  story: boolean,
  set: SeedSet,
): MemoryRecordView {
  const lesson = set.lessons[index % set.lessons.length] as readonly [string, string]
  const [task, check, file] = set.evidenceOf[index % set.evidenceOf.length] as readonly [
    string,
    string,
    string,
  ]
  const source = sourceFor(index, story)
  const owned = source === "task" || source === "repository"
  // The story's first lesson comes from its own task, the newest one.
  const at = story && index === 0 ? Date.parse("2026-12-02T15:00:00Z") : 1791446400000
  return {
    schema: 1,
    id: `demo-lesson-${index + 1}`,
    project: set.names[index % set.names.length]?.[0] ?? "pay",
    origin: "demo-device",
    revision: 1,
    kind: index % 3 === 0 ? "bugfix" : "pattern",
    title: index < set.lessons.length ? lesson[0] : `${lesson[0]} (${index + 1})`,
    content: lesson[1],
    tags: story ? [] : ["sample"],
    files: index % 2 === 0 ? [file] : [],
    source,
    author: source === "pilot" ? "Demo author" : undefined,
    sourceAt: source === "pilot" ? "2026-09-12" : undefined,
    evidence: owned ? { task, commit: null, checks: [check], recordedAt: at } : null,
    visibility: owned ? "project" : "private",
    state: index === 5 ? "retired" : "active",
    pinned: mode === "pinned" ? index % 4 === 0 && index < 20 : index === 0,
    createdAt: at,
    updatedAt: at,
  }
}

export function seedDemoRecords(mode: string, story: boolean): MemoryRecordView[] {
  if (mode === "empty") return []
  const set: SeedSet = story
    ? { names: STORY_NAMES, lessons: STORY_LESSONS, evidenceOf: STORY_EVIDENCE }
    : { names: NAMES, lessons: LESSONS, evidenceOf: EVIDENCE }
  const count = story ? set.lessons.length : 28
  const records = Array.from({ length: count }, (_, index) =>
    buildLessonRecord(index, mode, story, set),
  )
  if (!story) records.push(...extraPersonalRecords())
  return records
}

const REMOVED_LESSONS = [
  ["Round invoice totals once", "Round the invoice total once, after the lines are summed."],
  ["Keep meter ids stable", "A renamed meter keeps its id so old invoices still find it."],
  ["Retry ledger writes with one key", "Retry a ledger write with the key of its first attempt."],
  ["Log the currency on every charge", "Every charge log line names its currency."],
] as const

/** A project whose folder is gone, with a handful of lessons that move to a current project. */
export function seedRemovedProjects(
  mode: string,
): { id: string; name: string; records: MemoryRecordView[] }[] {
  if (mode === "empty") return []
  const id = "billing-legacy"
  return [
    {
      id,
      name: "acme/billing-legacy",
      records: REMOVED_LESSONS.map(([title, content], index) =>
        ownRecord(`demo-removed-${index + 1}`, {
          project: id,
          title,
          content,
          kind: "pattern",
          source: "task",
          visibility: "project",
          createdAt: 1790000000000,
          updatedAt: 1790000000000,
        }),
      ),
    },
  ]
}
