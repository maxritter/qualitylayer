import type { ConversationEvent } from "../../core/conversation/types.ts"
import type { WalkFile, Walkthrough } from "../../core/review/walkthrough.ts"
import type { TurnChanges } from "../../core/run/turn-snapshots.ts"
import type { Changes } from "../api.ts"

const files: WalkFile[] = [
  {
    path: "services/reports/usage-export.ts",
    status: "M",
    additions: 68,
    deletions: 16,
  },
  {
    path: "services/reports/usage-export.test.ts",
    status: "A",
    additions: 31,
    deletions: 0,
  },
  { path: "src/export/account-filter.ts", status: "M", additions: 12, deletions: 6 },
  { path: "src/export/types.ts", status: "M", additions: 5, deletions: 4 },
  { path: "docs/export.md", status: "M", additions: 4, deletions: 4 },
]

// Illustrative excerpts, not complete source at an exact saved revision.
const excerpts = [
  [
    "-const accounts = await store.activeAccounts()",
    "+const accounts = await store.accountsActiveDuring(period)",
    "+return accounts.map(account => exportUsage(account, period))",
  ],
  [
    "+test('includes accounts archived during the period', async () => {",
    "+  expect(await exportRows(period)).toContainEqual(archivedDuringPeriod)",
    "+})",
  ],
  [
    "-return account.archivedAt === null",
    "+return account.archivedAt === null || account.archivedAt >= period.start",
  ],
  [
    "-type ExportRow = { accountId: string }",
    "+type ExportRow = { accountId: string; archivedOn: string | null }",
  ],
  [
    "-Only active accounts are included.",
    "+Accounts archived during the reporting period are included.",
    "+Usage after an account's archive date is excluded.",
  ],
]

export function chatFileDiff(path: string): string {
  const index = files.findIndex((file) => file.path === path)
  const file = files[index]
  const body = excerpts[index]
  if (!file || !body) throw new Error("That file is not part of this Chat's illustrative change.")
  const added = body.filter((line) => line.startsWith("+")).length
  const removed = body.filter((line) => line.startsWith("-")).length
  return [
    `diff --git a/${path} b/${path}`,
    ...(file.status === "A" ? ["new file mode 100644", "--- /dev/null"] : [`--- a/${path}`]),
    `+++ b/${path}`,
    `@@ -${removed ? "1" : "0"},${removed} +1,${added} @@ illustrative excerpt`,
    ...body,
    "",
  ].join("\n")
}

export function chatChanges(): Changes {
  return {
    base: "demo-chat-base",
    head: "demo-chat-current",
    files: structuredClone(files),
    commits: [],
    uncommitted: files.map((file) => file.path),
    diff: files.map((file) => chatFileDiff(file.path)).join("\n"),
  }
}

export const chatWalkthrough = (): Walkthrough => ({ files: structuredClone(files) })

export function chatTurnChanges(at: string, since: string): TurnChanges[] {
  return [
    {
      turn: 2,
      at,
      since,
      files: files.map((file) => ({
        path: file.path,
        status: file.status === "A" ? "added" : "modified",
        added: file.additions,
        removed: file.deletions,
      })),
      added: 120,
      removed: 30,
      more: 0,
    },
  ]
}

export function chatConversation(events: ConversationEvent[]): ConversationEvent[] {
  if (!events.length) return []
  const first = events.find((event) => event.id === "e1")
  const last = events.find((event) => event.id === "e2")
  return [
    {
      id: "chat-plan-reference",
      kind: "assistant",
      text: "I saved the export plan in `chat-plan.md` and the artifact in `.qualitylayer/artifacts/app-model/index.html`.",
    },
    { id: "chat-request", kind: "user", text: "Why does the usage export skip archived accounts?" },
    {
      id: "chat-findings",
      kind: "assistant",
      text: "The export selects only currently active accounts. I updated the period filter, export rows and regression tests to include accounts archived during the selected period.",
    },
    ...(first ? [first] : []),
    {
      id: "chat-followup",
      kind: "user",
      text: "Check long reporting periods and archive dates at the period boundary.",
    },
    {
      id: "chat-check",
      kind: "thinking",
      text: "Checking the export's period boundaries and account-name handling.",
      seconds: 14,
    },
    ...(last
      ? [
          {
            id: "chat-result",
            kind: "assistant" as const,
            text: "The example checks cover archive dates inside and outside the period.",
          },
          last,
        ]
      : []),
    ...events.filter((event) => event.id.startsWith("typed-")),
  ]
}
