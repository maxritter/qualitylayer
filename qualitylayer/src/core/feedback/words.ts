// The words a report's diagnostics are made of, shared by the page (what it shows before
// sending) and the server (what it lets through). Pure: no Node, no Bun.

import { AGENT_NAMES, NATIVE_AGENTS, type NativeAgent } from "../agents/ids.ts"
import { type LaunchDiagnostic, launchDiagnosticRows } from "../run/launch-diagnostics.ts"

/** The `Diagnostics` field that holds an agent's version: its id, but camel case for Claude Code. */
export const versionKey = (
  agent: NativeAgent,
):
  | "claudeCode"
  | "codex"
  | "pi"
  | "ohMyPi"
  | "opencode"
  | "cursor"
  | "grok"
  | "antigravity"
  | "copilot" => (agent === "claude-code" ? "claudeCode" : agent === "oh-my-pi" ? "ohMyPi" : agent)

export const ERROR_KINDS = [
  "network",
  "server",
  "render",
  "licence",
  "update",
  "feedback",
  "other",
] as const
export type ErrorKind = (typeof ERROR_KINDS)[number]

export type RecentErrors = { count: number; kinds: ErrorKind[] }

/** What the site's backend reads; its own list of keys is the same. */
export type Diagnostics = {
  app: string
  cli: string
  claudeCode?: string
  codex?: string
  pi?: string
  ohMyPi?: string
  opencode?: string
  cursor?: string
  grok?: string
  antigravity?: string
  copilot?: string
  os: string
  arch: "arm64" | "x64"
  /** The page as a kind of page; never a route, id or title. */
  page?: string
  tier?: "solo" | "team" | "trial"
  errors?: RecentErrors
  agentStarts?: LaunchDiagnostic[]
}

/** The panels that can be open on a page, as the page names them. */
export const PANELS = [
  "Approve menu",
  "Comments panel",
  "Cost panel",
  "Share",
  "Feedback",
  "Update sheet",
  "Command box",
] as const
const STEPS = ["Plan", "Implement", "Verify"] as const
const TABS = ["Workflow", "Licence", "About"] as const

const PAGE = new RegExp(
  `^(?:Home|Settings › (?:${TABS.join("|")})|a task · (?:${STEPS.join("|")}) step(?: · (?:${PANELS.join("|")}) open)?)$`,
)

/** The page kind if it is one of the fixed forms, otherwise nothing: a free-form page never leaves. */
export function pageKindOf(value: unknown): string | undefined {
  return typeof value === "string" && PAGE.test(value) ? value : undefined
}

/** The errors the page counted, cut to known kinds and a sane count. */
export function recentErrorsOf(value: unknown): RecentErrors | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const { count, kinds } = value as { count?: unknown; kinds?: unknown }
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) return undefined
  const known = Array.isArray(kinds)
    ? ERROR_KINDS.filter((kind) => (kinds as unknown[]).includes(kind))
    : []
  return { count: Math.min(count, 1_000_000), kinds: known }
}

const TIER_WORD = { solo: "Solo", team: "Team", trial: "Trial" } as const

/** The rows the sheet shows for "Show what is sent", in the words of the artifact. */
export function diagnosticRows(d: Diagnostics): { label: string; value: string }[] {
  const machine = d.arch === "arm64" && d.os.startsWith("macOS") ? "Apple silicon" : d.arch
  const agents = NATIVE_AGENTS.flatMap((agent) => {
    const version = d[versionKey(agent)]
    return version !== undefined ? [`${AGENT_NAMES[agent]} ${version}`] : []
  })
  const errors =
    d.errors === undefined || d.errors.count === 0
      ? "none in the last hour"
      : `${d.errors.count} in the last hour${d.errors.kinds.length > 0 ? ` (${d.errors.kinds.join(", ")})` : ""}`
  return [
    { label: "App", value: `QualityLayer ${d.app} · ${d.os} · ${machine}` },
    { label: "Command line", value: [d.cli, ...agents].join(" · ") },
    ...(d.page !== undefined ? [{ label: "Page", value: d.page }] : []),
    ...(d.tier !== undefined ? [{ label: "Licence", value: TIER_WORD[d.tier] }] : []),
    { label: "Recent errors", value: errors },
    ...(d.agentStarts ?? []).slice(0, 3).flatMap(launchDiagnosticRows),
  ]
}
