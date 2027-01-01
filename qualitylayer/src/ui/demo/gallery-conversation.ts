import type { ConversationEvent, ConversationSnapshot } from "../../core/conversation/types.ts"
import type { TurnChanges } from "../../core/run/turn-snapshots.ts"
import { PAYMENTS_REQUEST, STORY_SESSIONS } from "./story-sessions.ts"
import { ONLY_THE_WAIT_LIMIT } from "./wait-limit-request.ts"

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

/** What the agent says with the finished Plan. */
const PLAN_READY =
  "The cause is our own retry: it starts a new payment instead of asking about the first one.\n\nCodex read the Plan too and found the case where we crash right after the charge. It is covered now."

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
  // The payments task's own session at the steps where the website shows other example work
  // (docs/artifacts/demo-story.md): what the demo task's moments draw beside each step.
  "payments-plan-questions": {
    followup: [
      "How often does the bank not answer in time?",
      "9,406 of November's 1.2 million payments got no answer within 10 seconds. Each of them started our retry, and 412 customers paid twice, 61 of them on Black Friday.",
    ],
    request: PAYMENTS_REQUEST,
    reads: ["services/payments/src/charge.ts", "services/checkout/src/pay.ts"],
    command: "qualitylayer question ask",
    result: "Four questions ready in the Plan",
    answer:
      "The first question is yours to decide: what a customer sees while the bank is silent. I recommend “We are confirming your payment”, then the result.\n\nFour questions settle the scope: the silent bank, a bank that is down, a customer who cancels meanwhile, and how it goes live. Three helpers read the code meanwhile.",
    changed: [["docs/plans/no-double-charges/01-plan.md", 38, 0]],
  },
  "payments-plan-reading": {
    followup: [
      "What if we crash right after the charge?",
      "Then the bank has the money and we have no record of it: today nothing is saved before the charge. So the key has to be in the database first. The next worker finds it there and asks the bank, instead of charging again.",
    ],
    request: "Trace what happens today when the bank does not answer a charge.",
    reads: ["services/payments/src/charge.ts", "services/payments/src/worker.ts"],
    command: "rg -n 'timeout|retry|charge.succeeded' services/payments services/checkout",
    result: "10 s timeout, a retry without a key, the bank's message handled apart",
    answer:
      "After 10 seconds without an answer, `charge.ts` sends the charge again. The bank sees two payments and takes both.\n\nIt can do better: it takes the same key only once, and `GET /v2/charges?key=…` says what became of a charge. Three helpers that never saw your request checked these findings in `research/`; the Plan builds on them next.",
    working: true,
    changed: [["docs/plans/no-double-charges/research/r1.md", 64, 0]],
  },
  "payments-implement": {
    request: "Build the approved Plan against double charges.",
    followup: [
      "What if the message comes before the answer?",
      "Both want to close the same payment, so both first lock its row in `payment_attempts`. The first one closes it, the second finds it closed and changes nothing.\n\nThe test for the early message fails as expected. Now the lock that fixes it.",
    ],
    reads: ["services/payments/src/bank-message.ts", "services/payments/src/attempts.ts"],
    command: "npm test -- tests/payments/bank-message.test.ts",
    result: "1 failing test, as written first: an early message closes the payment twice",
    running: {
      edit: "services/payments/src/attempts.ts",
      command: "npm test -- tests/payments/bank-message.test.ts",
    },
    answer:
      "The bank's message now closes a payment that had no answer.\n\nNow the message that arrives before the answer. Its failing test comes first, in `tests/payments/bank-message.test.ts`.",
    working: true,
    changed: [
      ["services/payments/src/bank-message.ts", 41, 3],
      ["tests/payments/bank-message.test.ts", 58, 0],
    ],
  },
  "payments-plan": {
    request: PAYMENTS_REQUEST,
    reads: [
      "docs/plans/no-double-charges/research/r1.md",
      "docs/plans/no-double-charges/01-plan.md",
    ],
    command: "qualitylayer artifact new page-plan",
    result: "The page's file is ready to draw",
    answer:
      "Your eight answers are in the Plan. I am drawing the page you read before you approve: what happens when the bank is silent, today and after this, and both screens.\n\nIt follows one real payment, order 7731 over €84.00 on Black Friday.",
    working: true,
    changed: [["docs/plans/no-double-charges/01-plan.md", 168, 0]],
  },
  "payments-plan-ready": {
    request: PAYMENTS_REQUEST,
    reads: ["docs/plans/no-double-charges/01-plan.md", "reviews/plan.md"],
    command: "qualitylayer gate open plan",
    result: "The Plan is ready for your approval",
    answer: PLAN_READY,
    changed: [["docs/plans/no-double-charges/01-plan.md", 168, 0]],
  },
  // The person asked for a wait limit on the page; the agent drew it again.
  "payments-plan-revised": {
    followup: [
      "An order cannot wait forever. Give up after two hours and tell the customer.",
      "Done. After two hours the order is cancelled, nothing is charged, and the customer gets an email. If the bank took the money after all, it is given back. The fifth result now proves it.\n\nCompare shows the page as you read it beside the new one.",
    ],
    request: PAYMENTS_REQUEST,
    reads: ["docs/plans/no-double-charges/01-plan.md", "reviews/plan.md"],
    command: "qualitylayer gate open plan",
    result: "The Plan is ready for your approval",
    answer: PLAN_READY,
    changed: [["docs/plans/no-double-charges/01-plan.md", 168, 0]],
  },
  "payments-verify-checking": {
    request: "Build the approved Plan against double charges.",
    reads: ["docs/plans/no-double-charges/01-plan.md", "reviews/security.md"],
    command: "npm run replay -- --month 2026-11",
    result: "1,204,118 payments replayed · 9,406 without an answer · 0 charged twice",
    answer:
      "The project's checks pass, and five of the seven results are shown. A fresh reviewer reads the whole change, and Codex, from another vendor, reads it beside.\n\nWhat it finds I fix. You are not needed until your review opens.",
    working: true,
    changed: [["docs/plans/no-double-charges/03-verify.md", 41, 3]],
  },
  "payments-verify-fixing": {
    request: "Build the approved Plan against double charges.",
    reads: ["services/payments/src/worker.ts", "tests/payments/worker.test.ts"],
    command: "npm test -- tests/payments/worker.test.ts",
    result: "2 tests passed",
    answer:
      "The review found one race: two workers could ask the bank about the same payment at once, and both charged again. A worker now claims the payment before it asks, and the others skip it.\n\nThe reviewer looks at that fix only; the other six results stand.",
    working: true,
    changed: [
      ["services/payments/src/attempts.ts", 9, 4],
      ["tests/payments/worker.test.ts", 14, 0],
    ],
  },
  "payments-verify-running": {
    request: "Build the approved Plan against double charges.",
    reads: ["services/payments/src/charge.ts"],
    command: "qualitylayer done",
    result: "Types and lint passed · 214 of 372 test files",
    answer:
      "The change is built. The project's checks and the security scans run on the finished code now, side by side. The reviewers start when they pass.\n\nI draw the result page meanwhile.",
    working: true,
  },
  "payments-verify-left": {
    request: "Show me the finished change and its proof.",
    reads: ["docs/plans/no-double-charges/03-verify.md"],
    command: "qualitylayer done",
    result: "6 of 7 results proven · 1 check still red",
    answer:
      "Six of the seven results are proven. Two things stay open, and both are on your page.\n\nThe emails about cancelled orders went out, but the test mailbox was down, so nobody saw them arrive. And the browser of `npm run test:e2e` does not start on this machine, so that check is red.",
  },
  "payments-verify": {
    followup: [
      "Can two workers ask about the same payment?",
      "Not any more. A worker claims a payment before it asks the bank, and the others skip it. If that worker dies, the claim runs out and the next one asks; one that comes back late may not charge any more.\n\n`tests/payments/worker.test.ts` starts two workers on 20 silent payments: none is taken twice.",
    ],
    request: "Show me the finished change and its proof.",
    reads: ["docs/plans/no-double-charges/03-verify.md"],
    command: "qualitylayer done",
    result: "7 of 7 results proven · all checks passed",
    answer:
      "All seven results are proven. The reviewer found one race on the way, and it is fixed: two workers could ask the bank about the same payment at once.\n\nIt starts with 5 % of the payments and stops on its own if a single one is charged twice.",
  },
  "payments-pr": {
    followup: [
      "What happens after the checks pass?",
      "You review and merge the pull request. I can fix failing checks, but the merge stays yours.",
    ],
    request: "Approve the change and open its pull request.",
    reads: ["docs/plans/no-double-charges/03-verify.md"],
    command: "gh pr checks 436",
    result: "Typecheck and lint passed · integration tests running",
    answer:
      "Pull request #436 is open. Your approval and the verification evidence stay with this task.\n\nI’m following its checks. You keep control of the merge.",
    changed: [["docs/plans/no-double-charges/03-verify.md", 14, 2]],
  },
  // The same session once the pull request is merged: the end of the story.
  "payments-merged": {
    followup: [
      "Is anything left for me to do?",
      "No. The branch is merged and the task is closed. Its questions, the Plan, the proof and the review stay with the task, so the next change to payments can start from them.",
    ],
    request: "Merge it.",
    reads: ["docs/plans/no-double-charges/03-verify.md"],
    command: "gh pr merge 436 --squash",
    result: "Merged into main · 5 checks passed",
    answer:
      "Pull request #436 is merged into `main`. All five checks passed.\n\nFrom your first answer in the Plan to your approval took 7 h 40 min.",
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
  "plan-q": "payments-plan-questions",
  "plan-choices": "payments-plan-questions",
  "plan-outside": "payments-plan-questions",
  "plan-reading": "payments-plan-reading",
  "plan-approve": "payments-plan-ready",
  "plan-revised": "payments-plan-revised",
  "plan-decide": "payments-plan-last",
  "plan-findings": "payments-plan-review",
  "plan-light": "dates-plan",
  "impl-start": "payments-plan-ready",
  "impl-start-main": "payments-plan-ready",
  "impl-start-light": "dates-plan",
  "impl-first": "payments-implement-start",
  "impl-light": "dates-implement",
  "verify-light": "dates-verify",
  "verify-light-ready": "dates-ready",
  "verify-fixing": "payments-verify-fixing",
  "verify-left": "payments-verify-left",
  "verify-plain": "payments-verify",
  "verify-running": "payments-verify-running",
  now: "payments-implement",
  verify: "payments-verify",
  "verify-rechecking": "payments-verify-rechecking",
  "verify-outside": "payments-verify",
  "pr-merged": "payments-merged",
}

const PREFIX_SCENES: readonly [string, string][] = [
  ["plan", "payments-plan"],
  ["impl", "payments-implement"],
  ["verify", "payments-verify-checking"],
  ["pr-", "payments-pr"],
  ["approved", "payments-approved"],
  ["review-", "review-running"],
]

/** The payments session a moment (`?moment=`) draws: the one for the moment's step. */
export function storyScene(moment: string): string | undefined {
  if (moment in STORY_SESSIONS) return moment
  return EXACT_SCENES[moment] ?? PREFIX_SCENES.find(([prefix]) => moment.startsWith(prefix))?.[1]
}

/** The website's scenes of the payments task are its own sessions. */
const SCENE_OF: Record<string, string> = {
  terminal: "payments-plan-ready",
  plan: "payments-plan-ready",
  implement: "payments-implement",
  "verify-checking": "payments-verify-checking",
  verify: "payments-verify",
  "pull-request": "payments-pr",
}
const sceneName = (scene: string): string => SCENE_OF[scene] ?? scene

/** The session after the person sent the change back with words of their own. */
const afterSaid = ({ working, repo }: Scene, said: string): Scene => ({
  ...(repo ? { repo } : {}),
  request: said,
  reads: ["docs/plans/no-double-charges/03-verify.md"],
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
    ? { ...base, followup: [said, base.followup?.[1] ?? ONLY_THE_WAIT_LIMIT] }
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
