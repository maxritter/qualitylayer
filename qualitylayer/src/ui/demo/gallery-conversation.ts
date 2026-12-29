import type { ConversationEvent, ConversationSnapshot } from "../../core/conversation/types.ts"
import type { TurnChanges } from "../../core/run/turn-snapshots.ts"
import { ONLY_THE_CAP } from "./cap-request.ts"
import { STORY_SESSIONS } from "./story-sessions.ts"

export type Scene = {
  /** The repository it works in; the platform where none is named. */
  repo?: string
  request: string
  reads: string[]
  command: string
  result: string
  answer: string
  working?: boolean
  /** While it works: the file it edits after its answer, and the command it has started but not finished. */
  running?: { edit: string; command: string }
  followup?: [string, string]
  /** What the first turn changed in the worktree: a path, the lines added and removed. */
  changed?: [path: string, added: number, removed: number][]
}

/** The page's start: the first turn began 7 minutes before it and ended 5 minutes before it. */
const START = Date.now()
const ago = (seconds: number) => new Date(START - seconds * 1000).toISOString()
const TURN_BEGAN = 420
const TURN_ENDED = 300

const scenes: Record<string, Scene> = {
  ...STORY_SESSIONS,
  formatting: {
    request: "Compare the service timeouts and summarize the follow-up.",
    reads: ["services/gateway/src/retry.ts"],
    command: "Read the timeout configuration",
    result: "Three limits found",
    answer: [
      "# Service timeouts",
      "The shortest timeout is **5 seconds**.",
      "| Service | Timeout | Source |\n| --- | --- | --- |\n| Gateway | 5 s | `services/gateway/src/retry.ts` |\n| Worker | 30 s | `services/events/src/producer.ts` |\n| SDK | 60 s | `services/invoicing/src/outbox.ts` |",
      "> Changing the retry budget also changes the time a person waits.",
      "## Follow-up",
      "3. Keep the gateway limit.\n   - Check *slow responses*.\n4. Replace the ~~unbounded retry~~ with a bounded one.",
      "- [x] Read the limits\n\n- [ ] Run the regression\n\n  Keep `services/gateway/src/provider-client-with-a-long-name.ts` in the check.",
      "[API reference](https://example.com/reference) · ![Architecture diagram](https://example.com/diagram.png)",
      "```ts\nconst timeoutMs = 5_000\nawait send({ timeoutMs })\n```",
      "---",
      "The `timeoutMs` limit was added in `9ece81d`.",
      '<button onclick="run()">Run</button>',
      "I saved the screenshot at `/private/tmp/agent/session/scratchpad/screenshots/status-dark.png`.",
      "## Wide comparison",
      "| Service | Current | Proposed | Owner | Verification |\n| --- | --- | --- | --- | --- |\n| Gateway | 5 s | 5 s | Platform | `services/gateway/src/provider-client-with-a-long-name.ts` |\n| Worker | 30 s | 20 s | Operations | very-long-unbroken-reference-abcdefghijklmnopqrstuvwxyz-abcdefghijklmnopqrstuvwxyz |",
    ].join("\n\n"),
  },
  "plan-questions": {
    followup: [
      "Should a manual replay get a new delivery ID?",
      "Keep the original delivery ID so replay stays idempotent. Record each attempt separately, so support can see what happened without creating another event.",
    ],
    request: "Add reliable webhook delivery, including retries and replay.",
    reads: ["delivery/worker.ts", "retries/backoff.ts"],
    command: "qualitylayer question ask",
    result: "Four choices ready in the Plan",
    answer:
      "Five attempts is my recommendation: brief outages recover, while permanent failures stay visible for replay.\n\nThe request and the problem are in `01-plan.md`. Answer the choices in the Plan. I’ll keep each decision with the task.",
    changed: [["docs/plans/webhook-delivery/01-plan.md", 31, 0]],
  },
  // The usage-billing task's own session at the steps where the website shows other example work
  // (docs/artifacts/demo-story.md): what the demo task's moments draw beside each step.
  "billing-plan-questions": {
    followup: [
      "How late can a usage event really arrive?",
      "Up to seven days: that is how long the meter topic keeps events, and a broker outage in March delivered some six days late. Anything older has missed its invoice, so question 3 asks what happens to it.",
    ],
    request:
      "Bill API customers for usage while keeping seat customers on the invoices they know, and keep the gateway fast.",
    reads: ["services/gateway/src/request-id.ts", "services/billing/src/price.ts"],
    command: "qualitylayer question ask",
    result: "Four questions ready in the Plan",
    answer:
      "The first question is yours to decide: about 400 accounts pay by seat today. I recommend keeping them on the invoices they know until Finance moves each one.\n\nFour questions settle the scope: existing seat customers, the free allowance, late events and currency. Three helpers read the code meanwhile.",
    changed: [["docs/plans/usage-based-billing/01-plan.md", 38, 0]],
  },
  "billing-plan-reading": {
    followup: [
      "Can the meter slow the gateway down?",
      "Yes, every request passes through it. The reading marks that as the main risk, so the Plan has to keep each account's plan at hand and hold counting under two milliseconds.",
    ],
    request: "Trace how a billable request travels today, from the gateway to the invoice.",
    reads: ["services/gateway/src/request-id.ts", "services/ledger/src/write-once.ts"],
    command:
      "rg -n 'x-request-id|idempotencyKey' services/gateway services/ledger services/billing",
    result: "Request id, write-once ledger and invoice outbox found",
    answer:
      "The request id survives retries, so it can key the meter. The ledger already writes once per key, and invoices leave through an outbox with an idempotency key.\n\nKafka can deliver an event up to seven days late. Three helpers that never saw your request checked these findings in `research/`; the Plan builds on them next.",
    working: true,
    changed: [["docs/plans/usage-based-billing/research/r1.md", 64, 0]],
  },
  "billing-implement": {
    request: "Build the approved usage-billing Plan.",
    reads: ["services/billing/src/limits.ts", "tests/billing/limits.test.ts"],
    command: "npm test -- tests/billing/limits.test.ts",
    result: "1 failing test, as written first: a saved limit is not stored yet",
    running: {
      edit: "services/billing/src/limits.ts",
      command: "npm test -- tests/billing/limits.test.ts",
    },
    answer:
      "The usage API now returns each account's use against its limit.\n\nNow saving a limit on the Plan and limits page. The failing test comes first in `tests/billing/limits.test.ts`; a new limit counts from the next five-minute total.",
    working: true,
    changed: [
      ["services/billing/src/limits.ts", 41, 3],
      ["tests/billing/limits.test.ts", 58, 0],
    ],
  },
  "billing-plan": {
    request: "Turn the answers and the reading into a Plan I can approve.",
    reads: [
      "docs/plans/usage-based-billing/research/r1.md",
      "docs/plans/usage-based-billing/01-plan.md",
    ],
    command: "qualitylayer artifact new page-plan",
    result: "The page's file is ready to draw",
    answer:
      "Your eight answers are in the Plan. I am drawing the page you read before you approve: what changes for customers and Finance, both screens and the invoice.\n\nIt follows one real account, Northwind Traders, and its October requests.",
    working: true,
    changed: [["docs/plans/usage-based-billing/01-plan.md", 168, 0]],
  },
  "billing-plan-ready": {
    request: "Turn the answers and the reading into a Plan I can approve.",
    reads: ["docs/plans/usage-based-billing/01-plan.md", "reviews/plan.md"],
    command: "qualitylayer gate open plan",
    result: "The Plan is ready for your approval",
    answer:
      "The Plan is one page: what changes, both screens you can try and the invoice. Codex read it too; seven of its nine points changed the Plan.\n\nAfter your approval I build it here. Nothing goes live before you merge.",
    changed: [["docs/plans/usage-based-billing/01-plan.md", 168, 0]],
  },
  // The person asked for a cap on the page; the agent drew it again.
  "billing-plan-capped": {
    followup: [
      "What if a customer's script runs wild? Put a cap on the extra.",
      "Done. The extra ends at 50 % above the limit: at 225,000 requests the API answers 429 until the month ends. The page says so where you decided it and on the customer's screen, and the fifth result now proves it.\n\nCompare shows the page as you read it beside the new one.",
    ],
    request: "Turn the answers and the reading into a Plan I can approve.",
    reads: ["docs/plans/usage-based-billing/01-plan.md", "reviews/plan.md"],
    command: "qualitylayer gate open plan",
    result: "The Plan is ready for your approval",
    answer:
      "The Plan is one page: what changes, both screens you can try and the invoice. Codex read it too; seven of its nine points changed the Plan.",
    changed: [["docs/plans/usage-based-billing/01-plan.md", 168, 0]],
  },
  "billing-verify-checking": {
    request: "Build the approved usage-billing Plan.",
    reads: ["docs/plans/usage-based-billing/01-plan.md", "reviews/security.md"],
    command: "npm run compare -- --days 90 --against invoices",
    result: "1,204 invoices counted again · largest gap 0.04 %",
    answer:
      "The project's checks pass, and four of the six results are shown. A fresh reviewer reads the whole change, and Codex, from another vendor, reads it beside.\n\nWhat it finds I fix. You are not needed until your review opens.",
    working: true,
    changed: [["docs/plans/usage-based-billing/03-verify.md", 41, 3]],
  },
  "billing-verify-fixing": {
    request: "Build the approved usage-billing Plan.",
    reads: ["services/billing/src/alerts.ts", "tests/billing/alerts.test.ts"],
    command: "npm test -- tests/billing/alerts.test.ts",
    result: "2 tests passed",
    answer:
      "The review found one thing: the email at 100 % waited for the next total and came too late. It now goes out with the total that crosses the limit.\n\nThe reviewer looks at that fix only; the other five results stand.",
    working: true,
    changed: [
      ["services/billing/src/alerts.ts", 9, 4],
      ["tests/billing/alerts.test.ts", 14, 0],
    ],
  },
  "billing-verify-running": {
    request: "Build the approved usage-billing Plan.",
    reads: ["services/billing/src/limits.ts"],
    command: "qualitylayer done",
    result: "Types and lint passed · 214 of 372 test files",
    answer:
      "The change is built. The project's checks and the security scans run on the finished code now, side by side. The reviewers start when they pass.\n\nI draw the result page meanwhile.",
    working: true,
  },
  "billing-verify-left": {
    request: "Show me the finished change and its proof.",
    reads: ["docs/plans/usage-based-billing/03-verify.md"],
    command: "qualitylayer done",
    result: "5 of 6 results proven · 1 check still red",
    answer:
      "Five of the six results are proven. Two things stay open, and both are on your page.\n\nThe two emails went out, but the test mailbox was down, so nobody saw them arrive. And the browser of `npm run test:e2e` does not start on this machine, so that check is red.",
  },
  "billing-verify": {
    request: "Show me the finished change and its proof.",
    reads: ["docs/plans/usage-based-billing/03-verify.md"],
    command: "qualitylayer done",
    result: "6 of 6 results proven · all checks passed",
    answer:
      "All six results are proven, and the result page shows both screens as they are built. The reviewer found one bug on the way, and it is fixed: the email at 100 % came too late.\n\nMerging changes nothing for customers yet. Every account stays on seats until Finance switches it.",
  },
  "billing-pr": {
    followup: [
      "What happens after the checks pass?",
      "You review and merge the pull request. I can fix failing checks, but the merge stays yours.",
    ],
    request: "Approve the change and open its pull request.",
    reads: ["docs/plans/usage-based-billing/03-verify.md"],
    command: "gh pr checks 412",
    result: "Typecheck and lint passed · integration tests running",
    answer:
      "Pull request #412 is open. Your approval and the verification evidence stay with this task.\n\nI’m following its checks. You keep control of the merge.",
    changed: [["docs/plans/usage-based-billing/03-verify.md", 14, 2]],
  },
  // The same session once the pull request is merged: the end of the story.
  "billing-merged": {
    followup: [
      "Is anything left for me to do?",
      "No. The branch is merged and the task is closed. Its questions, the Plan, the proof and the review stay with the task, so the next change to billing can start from them.",
    ],
    request: "Merge it.",
    reads: ["docs/plans/usage-based-billing/03-verify.md"],
    command: "gh pr merge 412 --squash",
    result: "Merged into main · 5 checks passed",
    answer:
      "Pull request #412 is merged into `main`. All five checks passed.\n\nFrom your first answer in the Plan to your approval took 7 h 40 min.",
  },
  artifact: {
    followup: [
      "Can a half-moved job type run on both clients?",
      "Yes, by share: report.nightly sends 25 % of its jobs to the new client. Each job still runs on exactly one.",
    ],
    request: "Draw the queue migration console before we build it.",
    reads: ["artifacts/queue-console.html", "reviews/queue-console-feedback.md"],
    command: "qualitylayer artifact check queue-console",
    result: "Default, Loading and Error states checked",
    answer:
      "Each job type moves only after its parity check passes, and Roll back stays beside Move.\n\nA locked job type now names who must review it. The page is `artifacts/queue-console.html`.",
    changed: [["artifacts/queue-console.html", 58, 9]],
  },
}

const EXACT_SCENES: Record<string, string> = {
  "plan-q": "billing-plan-questions",
  "plan-choices": "billing-plan-questions",
  "plan-outside": "billing-plan-questions",
  "plan-reading": "billing-plan-reading",
  "plan-approve": "billing-plan-ready",
  "plan-capped": "billing-plan-capped",
  "plan-decide": "billing-plan-last",
  "plan-findings": "billing-plan-review",
  "plan-light": "dates-plan",
  "impl-start": "billing-plan-ready",
  "impl-start-main": "billing-plan-ready",
  "impl-start-light": "dates-plan",
  "impl-first": "billing-implement-start",
  "impl-light": "dates-implement",
  "verify-light": "dates-verify",
  "verify-light-ready": "dates-ready",
  "verify-fixing": "billing-verify-fixing",
  "verify-left": "billing-verify-left",
  "verify-plain": "billing-verify",
  "verify-running": "billing-verify-running",
  now: "billing-implement",
  verify: "billing-verify",
  "verify-rechecking": "billing-verify-rechecking",
  "verify-outside": "billing-verify",
  "pr-merged": "billing-merged",
}

const PREFIX_SCENES: readonly [string, string][] = [
  ["plan", "billing-plan"],
  ["impl", "billing-implement"],
  ["verify", "billing-verify-checking"],
  ["pr-", "billing-pr"],
  ["approved", "billing-approved"],
  ["review-", "review-running"],
]

/** The usage-billing session a moment (`?moment=`) draws: the one for the moment's step. */
export function storyScene(moment: string): string | undefined {
  if (moment in STORY_SESSIONS) return moment
  return EXACT_SCENES[moment] ?? PREFIX_SCENES.find(([prefix]) => moment.startsWith(prefix))?.[1]
}

/** The website's scenes of the billing task are its own sessions. */
const SCENE_OF: Record<string, string> = {
  terminal: "billing-plan-ready",
  plan: "billing-plan-ready",
  implement: "billing-implement",
  "verify-checking": "billing-verify-checking",
  verify: "billing-verify",
  "pull-request": "billing-pr",
}
const sceneName = (scene: string): string => SCENE_OF[scene] ?? scene

/** The session after the person sent the change back with words of their own. */
const afterSaid = ({ working, repo }: Scene, said: string): Scene => ({
  ...(repo ? { repo } : {}),
  request: said,
  reads: ["docs/plans/usage-based-billing/03-verify.md"],
  command: "qualitylayer done",
  result: working ? "Project checks passed" : "Every result proven · all checks passed",
  answer: working
    ? "I am on it. The reviewer checks the results your comment touches again, and the page is drawn to match."
    : "Your comment is taken care of. The reviewer checked the change again, every result is proven, and the page shows it as it is now.",
  ...(working ? { working } : {}),
})

/** At the Plan the person's words follow what the session had; at the result a new turn takes them up. */
function sceneSaid(name: string, said: string | undefined): Scene | undefined {
  const base = scenes[name]
  if (base === undefined || said === undefined) return base
  return /plan|cause/.test(name)
    ? { ...base, followup: [said, base.followup?.[1] ?? ONLY_THE_CAP] }
    : afterSaid(base, said)
}

/** The session at a place of a story. */
export const sceneAt = (at: string, said?: string): Scene | undefined =>
  sceneSaid(storyScene(at) ?? "", said)

/** Illustrative stage-specific records, rendered by the production Conversation component. */
export function galleryConversation(
  scene: string,
  /** The person's own comment, when they sent the change back. */
  said?: string,
): Pick<ConversationSnapshot, "events" | "state" | "workers"> | undefined {
  const value = sceneSaid(sceneName(scene), said)
  if (!value) return undefined
  const events: ConversationEvent[] = [
    {
      id: "gallery-request",
      kind: "user",
      text: value.request,
      at: ago(TURN_BEGAN),
    },
    ...value.reads.flatMap((path, i): ConversationEvent[] => [
      {
        id: `gallery-read-${i}`,
        kind: "tool",
        callId: `gallery-read-${i}`,
        name: "Read",
        tool: "read",
        target: `~/code/${value.repo ?? "platform"}/${path}`,
      },
      {
        id: `gallery-read-${i}-result`,
        kind: "tool-result",
        callId: `gallery-read-${i}`,
        ok: true,
        summary: "Read the current source",
      },
    ]),
    {
      id: "gallery-check",
      kind: "tool",
      callId: "gallery-check",
      name: "Bash",
      tool: "qualitylayer",
      target: value.command,
    },
    {
      id: "gallery-check-result",
      kind: "tool-result",
      callId: "gallery-check",
      ok: true,
      summary: value.result,
    },
    { id: "gallery-answer", kind: "assistant", text: value.answer },
  ]
  return {
    events: [...events, ...afterAnswer(value)],
    state: value.working ? "working" : "idle",
    workers: [],
  }
}

const turnEnd = (id: string, endedAgo: number): ConversationEvent => ({
  id,
  kind: "turn-end",
  durationMs: 74_000,
  tokens: 28_000,
  at: ago(endedAgo),
})

/**
 * What follows the first answer. A follow-up means the first turn is finished: the Conversation folds
 * its work and lists what it changed. The last turn ends too, unless the agent is still at it.
 */
function afterAnswer({ followup, working, running, repo }: Scene): ConversationEvent[] {
  const next: ConversationEvent[] = followup
    ? [
        turnEnd("gallery-first-end", TURN_ENDED),
        { id: "gallery-followup-question", kind: "user", text: followup[0], at: ago(120) },
        { id: "gallery-followup-answer", kind: "assistant", text: followup[1] },
      ]
    : []
  if (working && running)
    // The agent at work: its edit landed a moment ago, and its test run has not finished yet.
    next.push(
      {
        id: "gallery-edit",
        kind: "tool",
        callId: "gallery-edit",
        name: "Edit",
        tool: "edit",
        target: `~/code/${repo ?? "platform"}/${running.edit}`,
        at: ago(25),
      },
      {
        id: "gallery-edit-result",
        kind: "tool-result",
        callId: "gallery-edit",
        ok: true,
        summary: "Updated the file",
      },
      {
        id: "gallery-run",
        kind: "tool",
        callId: "gallery-run",
        name: "Bash",
        tool: "shell",
        target: running.command,
        at: ago(8),
      },
    )
  return working ? next : [...next, turnEnd("gallery-end", followup ? 60 : TURN_ENDED)]
}

/** What the first turn of a gallery session changed, as the server's record of that turn would say. */
export function galleryTurnChanges(scene: string): TurnChanges[] {
  const files = scenes[sceneName(scene)]?.changed
  if (!files) return []
  return [
    {
      turn: 1,
      since: ago(TURN_BEGAN + 20),
      at: ago(TURN_ENDED),
      files: files.map(([path, added, removed]) => ({
        path,
        status: removed === 0 ? ("added" as const) : ("modified" as const),
        added,
        removed,
      })),
      added: files.reduce((sum, [, added]) => sum + added, 0),
      removed: files.reduce((sum, [, , removed]) => sum + removed, 0),
      more: 0,
    },
  ]
}
