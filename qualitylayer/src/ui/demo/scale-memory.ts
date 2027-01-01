// The Memory of `?scale=large` (scale-settings.ts): 150 lessons across 12+ projects.

import {
  type MemoryApi,
  type MemoryPage,
  type MemoryPreview,
  type MemoryProject,
  type MemoryQuery,
  type MemoryRecordView,
  type MemorySource,
  PERSONAL_PROJECT,
} from "../../memory-contracts.ts"
import { LARGE_PROJECTS } from "./scale-tasks.ts"

const HOUR = 60 * 60_000

const RULES: readonly [string, string][] = [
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
  [
    "Save the key before the charge",
    "Write a payment's key in the transaction of its order, so a worker that takes over after a crash asks the bank instead of charging again.",
  ],
  [
    "Keep checkout fast",
    "Work that can wait runs after the customer has an answer; measure the slowest 5 % of checkouts before and after.",
  ],
  [
    "Name a failing check by its file",
    "When a check fails, say which file and which line failed before the command that ran, so a person can open it at once.",
  ],
  [
    "Never log a token",
    "Redact bearer tokens and signed URLs before a request is written to the log, including the retry line that repeats the header.",
  ],
  [
    "Prefer a worker over a request thread",
    "Move work that can take longer than a second to a worker with its own retry policy and report progress on the record.",
  ],
  [
    "Test the timezone edges",
    "Check the day boundary for a customer east of UTC and one west of it, and the hour that does not exist on a daylight saving change.",
  ],
  [
    "Show the empty state first",
    "Draw a list with no rows before drawing one with many, and say what appears there and who can add the first item.",
  ],
]

const CONTEXTS = [
  "in the billing service",
  "for the mobile app",
  "in the admin interface",
  "across the three regions",
  "in the nightly jobs",
  "for enterprise accounts",
  "in the public API",
  "when a team has hundreds of members",
  "for accounts created before the rewrite",
  "in the reporting warehouse",
]

const SOURCES: readonly MemorySource[] = ["task", "task", "repository", "task", "session", "manual"]
const KINDS = ["bugfix", "pattern", "decision", "discovery", "architecture"] as const

/** 150 lessons about the projects and 6 about the person, with every source and both visibilities. */
function lessons(): MemoryRecordView[] {
  const projects = LARGE_PROJECTS.map((project) => project.id)
  const project = (at: number) =>
    at % 23 === 0 ? PERSONAL_PROJECT : (projects[at % projects.length] as string)
  return Array.from({ length: 150 }, (_, at): MemoryRecordView => {
    const rule = RULES[at % RULES.length] as readonly [string, string]
    const context = CONTEXTS[(at + Math.floor(at / RULES.length)) % CONTEXTS.length] as string
    const source = at % 11 === 4 ? "pilot" : (SOURCES[at % SOURCES.length] as MemorySource)
    const owned = source === "repository" || source === "task"
    return {
      schema: 1,
      id: `large-lesson-${at + 1}`,
      project: project(at),
      origin: "demo-device",
      revision: 1,
      kind: KINDS[at % 5] ?? "pattern",
      title: `${rule[0]} ${context}`,
      content:
        `${rule[1]} ${at % 4 === 0 ? "Check it again when the code it names changes, and retire it when the code goes away." : ""}`.trim(),
      tags: ["sample"],
      files:
        at % 2 === 0
          ? [`services/${(rule[0] ?? "").split(" ")[0]?.toLowerCase()}/src/index.ts`]
          : [],
      source,
      ...(source === "pilot" ? { author: "Demo author", sourceAt: "2026-09-12" } : {}),
      evidence: owned
        ? {
            task: `2026-10-${String(1 + (at % 28)).padStart(2, "0")}-lesson-${at + 1}`,
            commit: null,
            checks: [`tests/lessons/lesson-${at + 1}.test.ts`],
            recordedAt: 1791446400000 + at * HOUR,
          }
        : null,
      visibility: owned ? "project" : "private",
      state: at % 17 === 5 ? "retired" : "active",
      pinned: at % 29 === 0,
      createdAt: 1791446400000 + at * HOUR,
      updatedAt: 1791446400000 + at * HOUR,
    }
  })
}

function pageOf<T>(items: T[], cursor?: string, limit = 20): MemoryPage<T> {
  const offset = Math.max(0, Number(cursor) || 0)
  const size = Math.max(1, Math.min(20, limit))
  return {
    items: structuredClone(items.slice(offset, offset + size)),
    total: items.length,
    next: offset + size < items.length ? String(offset + size) : null,
  }
}

function previewOf(record: MemoryRecordView): MemoryPreview {
  const { content, ...metadata } = record
  return { ...metadata, preview: content.slice(0, 180), pinned: record.pinned === true }
}

function largeMemoryProjects(): MemoryProject[] {
  return [
    ...LARGE_PROJECTS.map(
      (project): MemoryProject => ({
        id: project.id,
        name: project.name,
        root: project.paths[0] ?? `/demo/${project.id}`,
        sharing: project.id === "pay" || project.id === "platform",
        count: 0,
        git: true,
      }),
    ),
    ...Array.from(
      { length: 52 },
      (_, at): MemoryProject => ({
        id: `service-${String(at + 13).padStart(2, "0")}`,
        name: `acme/service-${String(at + 13).padStart(2, "0")}`,
        root: `/demo/service-${at + 13}`,
        sharing: false,
        count: 0,
        git: true,
      }),
    ),
  ]
}

function matchesQuery(record: MemoryRecordView, query: MemoryQuery | undefined): boolean {
  if (query?.project && record.project !== query.project) return false
  if (query?.source && query.source !== "all" && query.source !== record.source) return false
  if (query?.scope && query.scope !== "all" && query.scope !== record.visibility) return false
  const words = query?.query?.toLowerCase() ?? ""
  if (!words) return true
  return `${record.title} ${record.content} ${record.files.join(" ")}`.toLowerCase().includes(words)
}

function findRecord(records: MemoryRecordView[], id: string): MemoryRecordView {
  const found = records.find((record) => record.id === id)
  if (found === undefined) throw new Error("This memory is not in the demonstration.")
  return found
}

function isSharedRecord(projects: MemoryProject[], record: MemoryRecordView): boolean {
  if (record.visibility !== "project") return false
  return (
    record.source === "repository" ||
    projects.find((project) => project.id === record.project)?.sharing === true
  )
}

/** The Memory of the large demo: the demo's own settings and imports, with 150 lessons of its own. */
export function largeMemory(base: MemoryApi): MemoryApi {
  const records = lessons()
  const projects = largeMemoryProjects()
  const sharedOf = (record: MemoryRecordView) => isSharedRecord(projects, record)
  const withShared = (record: MemoryRecordView): MemoryRecordView => ({
    ...record,
    shared: sharedOf(record),
  })
  return {
    ...base,
    overview: async (project) => {
      const seen = await base.overview(project)
      const scoped = records.filter((record) => !project || record.project === project)
      return {
        ...seen,
        total: scoped.length,
        shared: scoped.filter(sharedOf).length,
        imported: scoped.filter((record) => record.source === "pilot").length,
        projects: projects.length,
        sharedProjects: {
          shared: projects.filter((item) => item.sharing).length,
          total: projects.length,
        },
        recent: scoped.slice(0, 3).map(previewOf),
      }
    },
    projects: async (query) => {
      const words = query?.query?.toLowerCase()
      const found = projects
        .filter((project) => !words || project.name.toLowerCase().includes(words))
        .map((project) => ({
          ...project,
          count: records.filter((record) => record.project === project.id).length,
        }))
      return pageOf(found, query?.cursor, query?.limit)
    },
    sharing: async (id, sharing) => {
      const project = projects.find((item) => item.id === id)
      if (project === undefined) throw new Error("This project is not in the demonstration.")
      project.sharing = sharing
      return { ...project, count: records.filter((record) => record.project === id).length }
    },
    list: async (query) => {
      const found = records.filter((record) => matchesQuery(record, query))
      return pageOf(
        found.map((record) => ({ ...previewOf(record), shared: sharedOf(record) })),
        query?.cursor,
        query?.limit,
      )
    },
    read: async (id) => structuredClone(withShared(findRecord(records, id))),
    retire: async (id, active) => {
      const record = findRecord(records, id)
      record.state = active ? "active" : "retired"
      if (!active) record.pinned = false
      record.revision += 1
      if (active) delete record.retired
      else record.retired = { reason: "", by: "you", at: Date.now() }
      return structuredClone(record)
    },
    confirm: async (id, reason) => {
      const record = findRecord(records, id)
      record.checked = { commit: "0".repeat(40), at: Date.now(), ...(reason ? { reason } : {}) }
      record.sources = { state: "unchanged" }
      return structuredClone(record)
    },
    pin: async (id, pinned) => {
      const record = findRecord(records, id)
      if (pinned && record.state !== "active")
        throw new Error("A retired lesson cannot be pinned. Restore it first.")
      record.pinned = pinned
      return structuredClone(withShared(record))
    },
    pinned: async (project) =>
      records
        .filter(
          (record) => record.project === project && record.pinned && record.state === "active",
        )
        .map(previewOf),
  }
}
