// The sections of Settings, in the order the sidebar lists them: each with its icon, its one lead
// line, the words a search for it answers to, and the rows it holds (what a search for a single
// setting finds). Opening a section is `#/settings/<id>`; legacy aliases keep old links working.
// A section marked `unlisted` (Permissions) is found by the search and opened by links, never
// listed in the sidebar while the search is empty.

import {
  BellIcon,
  BotIcon,
  BoxIcon,
  BrainIcon,
  CpuIcon,
  GaugeIcon,
  GitBranchIcon,
  InfoIcon,
  KeyRoundIcon,
  type LucideIcon,
  PaletteIcon,
  ServerIcon,
  ShareIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  WebhookIcon,
} from "lucide-react"
import { AGENT_NAMES, NATIVE_AGENTS } from "../../core/agents/ids.ts"
import { PLAN_LABELS } from "../licence-words.ts"
import { machineFrame } from "../machines/framed.ts"
import { LEAVES_LABELS } from "./AboutLeaves.tsx"

export type SettingsSection = {
  id: string
  label: string
  icon: LucideIcon
  /** One line under the section's name: what it is for. */
  lead: string
  /** Words the section answers to besides its name and its rows. */
  words: string
  /** The labels of the rows the section holds, as the page shows them. */
  rows: readonly string[]
  /** Group names that a search can find. */
  groups?: readonly string[]
  /** Found by the search and opened by links, never listed while the search is empty. */
  unlisted?: boolean
}

const ENTRIES: readonly SettingsSection[] = [
  {
    id: "general",
    label: "General",
    icon: SlidersHorizontalIcon,
    lead: "New tasks, your agent and security data on this computer.",
    words:
      "interaction workflow defaults default factory standard override overrides pin pinned repository repositories follow instructions answer questions approve approval handover after plan continue session fresh build cadence where terminal ide own agent app claude code codex t3 code orca chat offer independent review design review security scans secrets osv advisories vulnerable packages local copy herdr",
    rows: [
      "Default for new tasks",
      "Repository overrides",
      "Offer QualityLayer",
      "Your instructions",
      "Answer questions in",
      "Approve in",
      "Panel in Herdr",
      "Dependency advisories",
    ],
    groups: ["New tasks", "Your agent", "Security data"],
  },
  {
    id: "agents",
    label: "Agents",
    icon: BotIcon,
    lead: "The coding agents QualityLayer starts on this computer.",
    words:
      "claude code codex pi opencode cursor grok antigravity github copilot sign in account version launch edit launch command extra arguments config folder default permission prompts permission mode bypass integration install repair another agent program terminal shell",
    rows: ["Program", "Arguments", "Shell"],
  },
  {
    id: "models",
    label: "Models",
    icon: BoxIcon,
    lead: "Choose which models plan, build and review changes.",
    words:
      "model models roles role ql/planner ql/builder ql/reviewer ql/fast planner builder reviewer fast opus sonnet fable haiku gpt grok gemini auto composer planning plan implement build lead full task small change subagents helpers chat review verify second opinion pairing custom migrated add a model catalog reported default recommended claude code codex pi opencode cursor antigravity github copilot",
    rows: ["Planner", "Builder", "Reviewer", "Fast"],
    groups: ["Agent", "Machine role defaults", "Model list"],
  },
  {
    id: "sessions",
    label: "Sessions",
    icon: CpuIcon,
    lead: "The agent sessions running on this computer.",
    words: "running idle memory stop quit background typing browsers paired",
    rows: ["Stop agents that sit idle", "Who can type in a session", "When you quit the App"],
  },
  {
    id: "machines",
    label: "Machines",
    icon: ServerIcon,
    lead: "Other computers you reach over ssh. Their agents keep working while this one sleeps.",
    words:
      "machine machines remote server vm workstation ssh host connect offline add remove another computer tunnel forward",
    rows: [],
    groups: ["Machines"],
  },
  {
    id: "memory",
    label: "Memory",
    icon: BrainIcon,
    lead: "Project lessons shared on your terms, and personal lessons that stay on this computer.",
    words:
      "lessons pin share import pilot shell factories .qualitylayer/factories docs/memories yours local only git sharing",
    rows: ["Remember useful lessons", "Lessons in every session"],
    groups: ["Local memory", "What travels in Git"],
  },
  {
    id: "source",
    label: "Git and editor",
    icon: GitBranchIcon,
    lead: "Where files open, and the pull requests agents watch.",
    words:
      "git github gh pull request checks editor vs code cursor zed finder terminal open watch wake needs you",
    rows: ["Open files and folders in", "Watch pull requests"],
    groups: ["Tools"],
  },
  {
    id: "permissions",
    label: "Permissions",
    icon: ShieldCheckIcon,
    lead: "What local components, commands and automations may run in each checkout.",
    words:
      "component trust trust grant grants granted consent component components factories.local.json sha digest revoke tier 2 sandbox view command review automation inbound checkout epoch",
    rows: [],
    groups: ["Granted permissions"],
    unlisted: true,
  },
  {
    id: "sharing",
    label: "Sharing",
    icon: ShareIcon,
    lead: "The links you made, and your ShipStatic key.",
    words:
      "share shared sharing link links url address password delete remove end expire expiry shipstatic api key online public page",
    rows: ["ShipStatic key"],
    groups: ["Your links"],
  },
  {
    id: "webhooks",
    label: "Webhooks",
    icon: WebhookIcon,
    lead: "Send outbound task events to your own tools.",
    words:
      "automation automations webhook webhooks outbound inbound schedule schedules trigger triggers cron api event events url command script hook integration zapier n8n jira linear ticket deliver delivery recent deliveries signing secret test add",
    rows: ["Set up by command", "Events and payload"],
    groups: ["Outbound webhooks", "From your agent or a script"],
  },
  {
    id: "notifications",
    label: "Notifications",
    icon: BellIcon,
    lead: "How QualityLayer tells you a task needs you.",
    words: "notify sound system alert browser",
    rows: ["Tell me when a task needs me", "Play a sound with it"],
  },
  {
    id: "appearance",
    label: "Appearance",
    icon: PaletteIcon,
    lead: "How the App and the agent terminal look.",
    words:
      "default view conversation terminal agent sessions theme themes palette gallery import export contrast colours colors mode dark mode light mode appearance system text size zoom bigger larger smaller readable scale font typeface geist atkinson hyperlegible animations motion reduce motion full reduced sidebar task rows detailed two lines one line font size weight spacing terminal colours cursor webgl scrollback",
    rows: [
      "Mode",
      "Animations",
      "Show agent sessions as",
      "Text size",
      "Task rows",
      "Font size",
      "Font",
      "Weight",
      "Letter spacing",
      "Line spacing",
      "Colours",
      "Blinking cursor",
      "Use WebGL",
      "Scrollback",
    ],
    groups: ["Theme", "Text", "Agent sessions", "Agent terminal"],
  },
  {
    id: "usage",
    label: "Usage",
    icon: GaugeIcon,
    lead: "Plan limits now, and what your agents used.",
    words:
      "plan limits left resets tokens cost estimated week hours days month model agent price sessions cache fast speed billed api key gateway breakdown chart",
    rows: ["Resume when a limit resets"],
  },
  {
    id: "licence",
    label: "Licence",
    icon: KeyRoundIcon,
    lead: "Your plan, your updates and your key.",
    words:
      "license key billing plan trial buy price subscription invoice payment seats renew year updates activate activation command computers individual business",
    rows: ["Updates until", "Licence key", "On another computer"],
    groups: ["Your licence"],
  },
  {
    id: "about",
    label: "About",
    icon: InfoIcon,
    lead: "This version, its updates, help and what changed.",
    words:
      "version update channel stable beta release notes help report issue wish github docs documentation server port localhost 41888 forward tunnel ssh restart open factories catalogue apache source privacy sent leaves max ritter",
    rows: [
      "Check for updates",
      "Update channel",
      "Open factories",
      "Built by Max Ritter",
      "Server port",
      "In use now",
      "Documentation",
      "Something wrong or a wish?",
      ...LEAVES_LABELS,
    ],
    groups: ["Source and author", "What leaves this computer", "Server"],
  },
]

/**
 * The sidebar's order in three runs (Max, 5 November 2026): how the work runs, how the App behaves
 * for you, then usage and About. A thin rule follows the last listed section of a run while the
 * search is empty. Permissions keeps its place for the search's order but is never listed.
 */
const ORDER = [
  "general",
  "agents",
  "models",
  "sessions",
  "machines",
  "memory",
  "source",
  "permissions",
  "sharing",
  "webhooks",
  "notifications",
  "appearance",
  "usage",
  "licence",
  "about",
] as const
export const RUN_ENDS: readonly string[] = ["source", "appearance"]

export const SECTIONS: readonly SettingsSection[] = ORDER.map(
  (id) => ENTRIES.find((entry) => entry.id === id) as SettingsSection,
)

const DEFAULT_SECTION = "general"

/** The group of Settings › About that What's new opens. */
export const WHATS_NEW = "What's new"

/** Legacy route aliases kept so bookmarks and older links land cleanly on their v16 destination. */
export const SECTION_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  interaction: "general",
  workflow: "general",
  defaults: "general",
  reviews: "general",
  automations: "webhooks",
  billing: "licence",
  git: "source",
  trust: "permissions",
  "component-trust": "permissions",
  "second-opinion": "models",
})

/** Former section names typed into the search: each finds its section first. */
export const SECTION_LEGACY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  interaction: "general",
  workflow: "general",
  defaults: "general",
  "component trust": "permissions",
  trust: "permissions",
  automations: "webhooks",
  billing: "licence",
  "second opinion": "models",
})

/**
 * The sections this page offers. Machines are added on the computer the person sits at, so a
 * machine's own page (shown framed in another computer's App) has no Machines section.
 */
const offered = (): readonly SettingsSection[] =>
  typeof window === "undefined" || machineFrame() === null
    ? SECTIONS
    : SECTIONS.filter((section) => section.id !== "machines")

/** What a row is also called: legacy names, browser notifications, updates. */
export const ROW_ALIASES: Record<string, readonly string[]> = {
  // The group's title until the notes are read.
  [WHATS_NEW]: ["Release notes"],
  "Default for new tasks": [
    "Default factory",
    "Default on this computer",
    "Workflow",
    "Approval cadence",
    "After Plan approval",
  ],
  "Repository overrides": ["Add override", "Follow default", "Repository default"],
  "Model list": NATIVE_AGENTS.map((agent) => `${AGENT_NAMES[agent]} models`),
  "ql/planner": ["Plan"],
  "ql/builder": ["Implement", "Build lead"],
  "ql/reviewer": ["Independent review", "Second opinion"],
  "ql/fast": ["Small change", "Helpers"],
  "Tell me when a task needs me": ["Browser notifications"],
  "Check for updates": ["Updates"],
  "Your licence": PLAN_LABELS,
  "Updates until": ["Updates ended", "Add a year of updates"],
}

/** The section a route names (resolving legacy aliases); General when unknown. */
export function sectionOf(tab: string | undefined): SettingsSection {
  const normalized = tab !== undefined ? (SECTION_ALIASES[tab] ?? tab) : undefined
  const found = offered().find((section) => section.id === normalized)
  return found ?? (SECTIONS.find((section) => section.id === DEFAULT_SECTION) as SettingsSection)
}

type SettingsHit = {
  section: SettingsSection
  /** The rows and groups whose own name matches, shown under the section, best first. */
  rows: string[]
}

/** A word without its plural s, so "updates" and "update" are the same word. */
const stem = (word: string): string => (word.length > 3 ? word.replace(/s$/, "") : word)
const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(stem)

/**
 * How well a name answers the words typed, lower is better: 0 is the name itself, 1 holds every
 * word among its own (fewer other words is better), 2 holds them as the start of its words,
 * 3 anywhere in its letters. Null: it does not answer.
 */
function nameScore(typed: string[], name: string): number | null {
  const own = wordsOf(name)
  if (own.length === typed.length && typed.every((word, at) => own[at] === word)) return 0
  if (typed.every((word) => own.includes(word))) return 1 + (own.length - typed.length) / 100
  if (typed.every((word) => own.some((have) => have.startsWith(word)))) return 2
  const lower = name.toLowerCase()
  return typed.every((word) => lower.includes(word)) ? 3 : null
}

const best = (scores: (number | null)[]): number | null => {
  const found = scores.filter((score): score is number => score !== null)
  return found.length === 0 ? null : Math.min(...found)
}

/**
 * The sections a search finds, best first: a section named by the words (or a legacy alias), then
 * a group, then a row named by them, then a partial match, then a match in what the section holds,
 * each in the sidebar's order; with the rows and groups that matched by their own name, best first.
 */
export function findSettings(query: string): SettingsHit[] {
  const typed = wordsOf(query)
  const sections = offered()
  if (typed.length === 0)
    return sections
      .filter((section) => section.unlisted !== true)
      .map((section) => ({ section, rows: [] }))
  const trimmed = query.trim().toLowerCase()
  const legacyTarget = SECTION_LEGACY_LABELS[trimmed]
  const hits = sections.flatMap((section, order) => {
    const entries = [
      ...(section.groups ?? []).map((name) => ({ name, group: true })),
      ...section.rows.map((name) => ({ name, group: false })),
    ]
      .map((entry) => ({
        ...entry,
        score: best(
          [entry.name, ...(ROW_ALIASES[entry.name] ?? [])].map((name) => nameScore(typed, name)),
        ),
      }))
      .filter((entry): entry is typeof entry & { score: number } => entry.score !== null)
      .sort((x, y) => x.score - y.score)
    const own = legacyTarget === section.id ? 0 : nameScore(typed, section.label)
    const text = [section.label, section.words, ...section.rows, ...(section.groups ?? [])]
      .join(" ")
      .toLowerCase()
    const holds = typed.every((word) => text.includes(word))
    if (entries.length === 0 && own === null && !holds) return []
    const exact = entries.filter((entry) => entry.score === 0)
    let rank = 4
    if (own === 0) rank = 0
    else if (exact.some((entry) => entry.group)) rank = 1
    else if (exact.length > 0) rank = 2
    else if (entries.length > 0 || own !== null) rank = 3
    const lead = Math.min(own ?? 9, entries[0]?.score ?? 9)
    // A section named by the words is the answer itself; its rows would only repeat it.
    const rows = own === 0 ? [] : entries.map((entry) => entry.name)
    return [{ section, rows, rank, lead, order }]
  })
  hits.sort((x, y) => x.rank - y.rank || x.lead - y.lead || x.order - y.order)
  return hits.map(({ section, rows }) => ({ section, rows }))
}
