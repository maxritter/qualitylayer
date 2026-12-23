import type { HelperKind } from "./labels.ts"

const KIND_BY_PREFIX: [RegExp, HelperKind][] = [
  [/^r\d+-/, "research"],
  [/^cs\d+-/, "slice"],
  [/^fx-/, "fix"],
  [/^q-security-/, "security"],
  [/^j\d+-/, "judge"],
]

/** What a helper id says it is, from the id the app handed out. */
export const kindOfId = (id: string): HelperKind | null =>
  KIND_BY_PREFIX.find(([re]) => re.test(id))?.[1] ?? null

const KIND_BY_TEXT: [RegExp, HelperKind][] = [
  [/you are reviewing: the/, "cross-review"],
  [/security/, "security"],
  [/\bjudge\b/, "judge"],
  [/\bfix\b/, "fix"],
  [/research/, "research"],
  [/\bslice\b/, "slice"],
]

/** What a helper was, from what it was told and what its starter called it, when it carries no id. */
export function kindOfText(prompt: string | null, description: string | null): HelperKind {
  const assignment = (prompt ?? "").slice(0, 400).toLowerCase()
  // A Chat slice helper's subagent name (`HELPER_ROLES.slice`) says what it was without a role line.
  const sliceBuild = /\bslice build\b/i.test(description ?? "")
  const assignedRole = /you are (?:a |the )?(?:reviewing: the|security|judge|fix|research)/.test(
    assignment,
  )
  if (!assignedRole && !sliceBuild) return "own-helper"
  const head = `${assignment}\n${sliceBuild ? "slice" : ""}`
  return KIND_BY_TEXT.find(([re]) => re.test(head))?.[1] ?? "own-helper"
}

/** Words of the machinery that never show on screen: an agent's own wording falls back to the kind's label. */
const BANNED =
  /\b(helpers?|judges?|verdicts?|gates?|probes?|rounds?|iterations?|cockpit|slice build)\b/i

/** An agent's own words for its task, when plain; else the fallback. */
const plainLabel = (text: string | null, fallback: string): string =>
  text !== null && text.trim() !== "" && !BANNED.test(text) ? text.trim() : fallback

/** The words after a leading verb of the starter's own name: "Research links" -> "links". */
const rest = (description: string | null, lead: RegExp): string | null => {
  const left = description?.replace(lead, "").trim() ?? ""
  return left === "" ? null : left
}

export type LabelInput = {
  kind: HelperKind
  id: string
  description: string | null
  /** The agent that did the work, as people say it ("Codex"); a reviewer's row names it. */
  reviewer?: string
}

/** A reviewer's row names the reviewer, as the thread does: "Second opinion · Codex". */
function reviewLabel(h: LabelInput): string {
  const name = h.reviewer
  if (name === undefined) return "Cross review"
  return /^cross-(?:plan|build|verify)-/.test(h.id)
    ? `Second opinion · ${name}`
    : `Cross review · ${name}`
}

function researchLabel(h: LabelInput): string {
  const found = rest(h.description, /^research\s*/i)
  const topic = found !== null && !BANNED.test(found) ? found : null
  const n = h.id.match(/^r(\d+)-/)?.[1]
  return topic !== null ? `Research · ${topic}` : n !== undefined ? `Research ${n}` : "Research"
}

function sliceLabel(h: LabelInput): string {
  const n = Number(h.id.match(/^cs(\d+)-/)?.[1] ?? h.description?.match(/slice (\d+)/i)?.[1])
  return Number.isFinite(n) ? `Step ${n}` : "Step"
}

const LABELS: Partial<Record<HelperKind, (h: LabelInput) => string>> = {
  security: () => "Security check",
  judge: () => "Checking",
  "cross-review": reviewLabel,
  research: researchLabel,
  slice: sliceLabel,
  fix: (h) => plainLabel(h.description, "Fix"),
}

/** The work a helper did, in plain words; judge parts are numbered later, across their group. */
export function helperLabel(h: LabelInput): string {
  const label = LABELS[h.kind]
  if (label !== undefined) return label(h)
  return h.description?.trim()
    ? `Claude Code's own helper · ${h.description.trim()}`
    : "Agent's own helper"
}

/** A judging run's id minus its part: `j1-s2-ab12` and `j1-s3-ab12` are parts of one run. */
const runOf = (id: string) => id.replace(/^(j\d+)-s\d+-/, "$1-")
const partOf = (id: string) => Number(id.match(/^j\d+-s(\d+)-/)?.[1] ?? 0)

function judgeLabel<H extends LabelInput>(h: H, runs: Map<string, H[]>, runKeys: string[]): string {
  const key = runOf(h.id)
  const run = runs.get(key) ?? [h]
  const parts = [...run].sort((a, b) => partOf(a.id) - partOf(b.id))
  const index = runKeys.indexOf(key)
  const lead =
    index === 0 ? "Checking" : index === 1 ? "Checking again" : `Checking · run ${index + 1}`
  return `${lead} · part ${parts.indexOf(h) + 1} of ${run.length}`
}

function numberDuplicateLabels<H>(order: readonly H[], labels: Map<H, string>): void {
  const seen = new Map<string, number>()
  for (const h of order) {
    const base = labels.get(h) ?? ""
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    if (n > 1) labels.set(h, `${base} · run ${n}`)
  }
}

/**
 * The labels of a task's helpers, told apart: the parts of one judging run are numbered across
 * it ("Checking · part 2 of 3", a later run says so), and a helper that did the same work as an
 * earlier one ("Step 3" restarted) says which run it is.
 */
export function labelHelpers<H extends LabelInput & { first: number | null }>(
  helpers: H[],
): (H & { label: string })[] {
  const order = [...helpers].sort(
    (a, b) => (a.first ?? 0) - (b.first ?? 0) || a.id.localeCompare(b.id),
  )
  const runs = new Map<string, H[]>()
  for (const h of order) {
    if (h.kind === "judge") runs.set(runOf(h.id), [...(runs.get(runOf(h.id)) ?? []), h])
  }
  const runKeys = [...runs.keys()]
  const labels = new Map<H, string>()
  for (const h of order) {
    labels.set(h, h.kind === "judge" ? judgeLabel(h, runs, runKeys) : helperLabel(h))
  }
  const unnumbered = order.filter((h) => h.kind === "slice" && labels.get(h) === "Step")
  if (unnumbered.length > 1)
    unnumbered.forEach((h, i) => {
      labels.set(h, `Step · part ${i + 1} of ${unnumbered.length}`)
    })
  numberDuplicateLabels(order, labels)
  return helpers.map((h) => ({ ...h, label: labels.get(h) ?? helperLabel(h) }))
}
