// What the Studio's page preview draws: one short acme section for each format, under the author's own
// headings and names, and a small task for the parts QualityLayer draws itself. Fictional throughout.

import type { PageFormat } from "../../core/factory/page-formats.ts"
import { type OutlineSection, titleKey } from "../../core/factory/page-outline.ts"
import type { Walkthrough } from "../../core/review/walkthrough.ts"
import type { ImplementView } from "../step-page/state.ts"
import type { DecisionRow, LimitRow } from "../steps/implement/changes-model.ts"
import type { ChecksView } from "../steps/verify/review-parts.tsx"

/** A screen of a fictional console as a small drawing: its heading, its fields and its button. */
const screen = (heading: string, fields: readonly string[], button: string, note = "") => {
  const field = (label: string, at: number) =>
    `<text x="${40 + (at % 2) * 250}" y="${118 + Math.floor(at / 2) * 62}" font-size="12" fill="#5f5f59">${label}</text><rect x="${40 + (at % 2) * 250}" y="${126 + Math.floor(at / 2) * 62}" width="230" height="30" rx="6" fill="#fff" stroke="#d9d9d3"/>`
  const foot = 140 + Math.ceil(fields.length / 2) * 62
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 360" width="560" height="360" font-family="system-ui,sans-serif"><rect width="560" height="360" fill="#f7f7f5"/><path d="M0 40h560" stroke="#d9d9d3"/><path d="M28 14l9 15H19z" fill="#1f6f54"/><text x="46" y="26" font-size="13" font-weight="600" fill="#1d1d1b">Acme console</text><text x="40" y="84" font-size="20" font-weight="600" fill="#1d1d1b">${heading}</text>${fields.map((label, at) => field(label, at)).join("")}<text x="40" y="${foot - 12}" font-size="12" fill="#b3261e">${note}</text><rect x="40" y="${foot}" width="150" height="34" rx="6" fill="#1f6f54"/><text x="115" y="${foot + 22}" text-anchor="middle" font-size="13" fill="#fff">${button}</text></svg>`
}
const BEFORE = screen(
  "Set up your workspace",
  ["Workspace name", "Region", "Time zone", "Currency"],
  "Continue",
)
const AFTER = screen("Name your first project", ["Project name"], "Create project")
const LOADING = screen("Name your first project", ["Project name"], "Creating Atlas…")
const TAKEN = screen(
  "Name your first project",
  ["Project name"],
  "Create project",
  "This name is taken.",
)

const address = (svg: string) =>
  `data:image/svg+xml,${encodeURIComponent(svg).replace(/[()]/g, (each) => (each === "(" ? "%28" : "%29"))}`
const picture = (title: string, svg: string) => `![${title}](${address(svg)})`

export const SAMPLE_SCREEN = "first-run"
export const SAMPLE_ARTIFACT = {
  title: "First run",
  html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>First run</title><style>body{margin:0}svg{display:block;width:100%;height:auto}</style></head><body>${AFTER}</body></html>`,
}

const BODIES: Record<PageFormat, string> = {
  text: "Admins can export the invoices of one month. The file holds exactly the rows the page shows.",
  note: "The export runs in the background, so the page can be closed.",
  warning: "The old table is dropped after **30 days**. Until then one command brings it back.",
  tabs: "### Cloud\n\nNothing to set. The export keeps files for seven days.\n\n### On-site\n\nSet `EXPORT_BUCKET` before the update.",
  bullets:
    "- **Exports read only.** No invoice changes.\n- **Large files arrive by email.** The page never waits.",
  steps:
    "1. **Switch the export off.** The button disappears at once.\n2. **Remove the emailed files.** One command clears the folder.\n3. **Tell the admins.** The message names the date it returns.",
  checklist:
    "- [x] Support has the help text\n- [ ] Finance knows the date\n- [ ] The old export has a banner",
  columns:
    "### In\n\n- Export button on Invoices\n- The month filter applies\n\n### Out\n\n- PDF export\n- Scheduled exports",
  cards:
    "### Admins\n\nAn Export button on Invoices.\n\n### Finance\n\nNo more monthly request by email.",
  options:
    "### A job writes the file (chosen)\n\nThe page never waits.\n\n### The page streams it\n\nSimpler, but stops with the tab.",
  timeline:
    "- **Monday:** Two internal accounts\n- **Thursday:** New accounts\n- **1 March:** Everyone",
  numbers:
    "- **Rows a month:** 412,000\n- **Export time:** 40 s, was 6 min\n- **File size:** 18 MB",
  facts:
    "- **Runs:** Daily at 05:30 UTC\n- **Late after:** 07:00 UTC\n- **Who is told:** The engineer on call",
  table:
    "| Risk | What we do |\n|---|---|\n| Two exports at once | The second one waits |\n| A slow month | A job writes the file |",
  diagram:
    '```mermaid\n---\ntitle: From the button to the email\n---\nflowchart LR\n  A["Invoices"] --> B["Export job"]\n  B --> C[("File store")]\n```',
  artifact: `<!-- ql:artifact ${SAMPLE_SCREEN} -->\n<!-- /ql:artifact -->`,
  pictures: `${picture("Creating the project", LOADING)}\n\n${picture("The name is taken", TAKEN)}`,
  compare: `${picture("Before", BEFORE)}\n\n${picture("After", AFTER)}`,
  snippet:
    '```ts src/invoices/export.ts\nexport async function exportMonth(month: string) {\n  const rows = await invoices.in(month)\n  return csv(rows, { separator: "," })\n}\n```',
  diff: "```diff\n--- a/config/export.yaml\n+++ b/config/export.yaml\n exports:\n-  wait: true\n+  wait: false\n+  keepDays: 7\n```",
  files:
    "- `src/invoices/export.ts` (new)\n- `src/invoices/Page.tsx` (changed)\n- `src/invoices/email-list.ts` (removed)",
}

/** Under a Standard heading without a format, what an agent writes there on Standard's page. */
const STANDARD_BODIES: Record<string, string> = {
  Problem: "Finance asks for the invoices of a month by email, about four times a week.",
  Scope: BODIES.columns.replace("### In", "### In scope").replace("### Out", "### Out of scope"),
  Interface: BODIES.artifact,
  Diagrams: BODIES.diagram,
  Approach:
    "**Chosen:** a job writes the file, and the page asks for it.\n\n- **Exports read only.** No invoice changes.\n- **One file each.** Two exports at once do not meet.",
}

/** The sample under the author's heading and names. */
export function sampleOf(section: OutlineSection): string {
  const standard = section.formatWritten
    ? undefined
    : Object.entries(STANDARD_BODIES).find(
        ([title]) => titleKey(title) === titleKey(section.title),
      )?.[1]
  const body = standard ?? BODIES[section.format]
  const own = section.names
  if (own.length === 0) return `## ${section.title}\n\n${body}\n`
  if (section.format === "table") {
    const rows = body
      .split("\n")
      .slice(2)
      .map((row) =>
        row
          .split("|")
          .slice(1, -1)
          .map((cell) => cell.trim()),
      )
    const lines = [
      own,
      own.map(() => "---"),
      ...rows.map((row) => own.map((_, at) => row[at % row.length])),
    ]
    return `## ${section.title}\n\n${lines.map((line) => `| ${line.join(" | ")} |`).join("\n")}\n`
  }
  // `### In` and `- **Runs:**` alike: the parts in turn, under the author's names.
  const heads = section.format === "facts" || section.format === "numbers"
  const parts = body.split(heads ? /\n(?=- )/ : /\n\n(?=### )/)
  const named = own.map((name, at) => {
    const part = parts[at % parts.length] ?? ""
    return heads
      ? part.replace(/\*\*[^*\n]+:\*\*/, `**${name}:**`)
      : part.replace(/^### .*/, `### ${name}`)
  })
  return `## ${section.title}\n\n${named.join(heads ? "\n" : "\n\n")}\n`
}

const point = (n: number, title: string, action: string, expected: string) =>
  `### ${n}. ${title}\n\n| Step | Action | Expected |\n|---|---|---|\n| A${n} | ${action} | ${expected} |\n`

/** The Plan's parts as its file holds them, by their Standard heading. */
export const SAMPLE_PLAN: Record<string, string> = {
  Summary:
    "## Summary\n\n- **Admins export invoices as a CSV file**, for the month they filter by.\n- Large exports arrive by email, so the page never waits.\n",
  "Done means": `## Done means\n\nRuns as: a script\n\n${point(1, "The file holds exactly the filtered invoices", "Export October", "same rows, same totals")}\n${point(2, "A large export arrives by email", "Export 12,000 invoices", "one email with the file")}`,
  "Decided with you":
    "## Decided with you\n\n- Plan · Which separator does the file use? — A comma, with a header row\n- Plan · How long does the file stay available? — Seven days\n",
  Reviews:
    "## Reviews\n\n**Plan review · Sonnet 5.6** · APPROVE: 1 item · 1 taken.\n- Two exports at once would write one file · Taken: each export has its own name.\n",
}

const slice = (n: number, title: string, done: number, tasks: number) => ({
  n,
  title,
  summary: "",
  status: done === tasks ? ("done" as const) : done > 0 ? ("run" as const) : ("wait" as const),
  segs: Array.from({ length: tasks }, (_, at) => (at < done ? ("d" as const) : ("" as const))),
  tasks,
  ...(n > 1 ? { dependsOn: [n - 1] } : {}),
})
export const SAMPLE_BUILD: {
  view: Pick<ImplementView, "slices">
  limits: LimitRow[]
  decisions: DecisionRow[]
} = {
  view: {
    slices: [
      slice(1, "The export writes a file", 3, 3),
      slice(2, "Large exports arrive by email", 1, 2),
      slice(3, "The button on Invoices", 0, 2),
    ],
  },
  limits: [{ id: "l1", card: null, text: "Amounts stay in EUR, as on the page." }],
  decisions: [
    {
      id: "d1",
      kind: "Build order",
      headline: "The email job comes before the button",
      detail: "The button needs both ways to answer.",
      replaced: [],
      approved: { tone: "unchanged", words: "as approved" },
    },
  ],
}

const changed = (path: string, status: string, additions: number, deletions: number) => ({
  path,
  status,
  additions,
  deletions,
  tasks: [],
})
const EXPORT_FILES = [
  changed("src/invoices/export.ts", "A", 84, 0),
  changed("src/invoices/export.test.ts", "A", 61, 0),
]
const PAGE_FILES = [changed("src/invoices/Page.tsx", "M", 18, 4)]
const proven = (n: number, text: string, action: string, expected: string) => ({
  n,
  text,
  steps: [
    {
      id: `A${n}`,
      n,
      text: `${action} → ${expected}`,
      action,
      expected,
      evidence: [],
      by: "review" as const,
    },
  ],
})
const PROVEN = [
  proven(
    1,
    "The file holds exactly the filtered invoices",
    "Export October",
    "same rows, same totals",
  ),
  proven(2, "A large export arrives by email", "Export 12,000 invoices", "one email with the file"),
]
export const SAMPLE_WALK: Walkthrough = {
  screens: [
    {
      key: "invoices",
      width: 560,
      theme: "light",
      outcome: "captured",
      stale: false,
      image: address(BEFORE),
      built: address(AFTER),
      verdict: "",
    },
  ],
  acceptance: {
    run: "sample",
    mode: "scripted",
    steps: PROVEN.flatMap(({ steps }) => steps),
    points: PROVEN,
  },
  totals: { commits: 2, files: 3, additions: 163, deletions: 4, slices: 2, tasks: 5 },
  counted: true,
  why: { sentence: "Finance asked for the invoices of a month as a file every week." },
  changed: "",
  points: PROVEN.map(({ n, text }) => ({
    n,
    outcome: text,
    status: "passed",
    proof: "",
    evidence: null,
  })),
  slices: [
    { n: 1, title: "The export writes a file", files: EXPORT_FILES },
    { n: 2, title: "The button on Invoices", files: PAGE_FILES },
  ].map(({ n, title, files }) => ({
    n,
    title,
    summary: "",
    tasks: [],
    decisions: [],
    files,
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    commits: 1,
  })),
  planDecisions: [],
  decided: [],
  fixes: [],
  notDoing: { plan: [], otherFiles: [], otherCommits: [] },
  checked: { lanes: [] },
  ship: { branch: "feat/invoice-export", base: "main", pr: null, shipped: false },
}
export const SAMPLE_CHECKS: ChecksView = {
  roundWords: "1 round",
  phase: "verified",
  stages: [
    {
      n: 1,
      name: "Project checks",
      state: "done",
      segments: ["d", "d"],
      checks: [
        { lane: "judge", name: "Tests", who: "QualityLayer", state: "done", result: "214 passed" },
        { lane: "judge", name: "Lint", who: "QualityLayer", state: "done", result: "clean" },
      ],
    },
    {
      n: 2,
      name: "Independent review",
      state: "done",
      segments: ["d"],
      checks: [
        { lane: "judge", name: "Review", who: "Sonnet 5.6", state: "done", result: "no finding" },
      ],
    },
  ],
}
