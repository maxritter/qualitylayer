// What the agent's session says at the places a story passes through between the demo's main moments, and in its
// smaller stories: the bug, the small change and the review. Written for the demo; nothing here ran.

import type { Scene } from "./gallery-conversation.ts"

/** The request the payments task began with. */
export const PAYMENTS_REQUEST =
  "Customers get charged twice when the bank is slow. Plan a fix that also survives a crash."

const PLAN = "docs/plans/no-double-charges/01-plan.md"
const DATES = "docs/plans/invoice-dates/01-plan.md"

/** A pull request and what follows it, the same words for every story. */
const pullRequest = (number: number): Record<string, Scene> => {
  const opened = { request: "Open the pull request.", reads: [] }
  return {
    [`pull-${number}-open`]: {
      ...opened,
      command: `gh pr checks ${number}`,
      result: "2 checks passed · 2 running",
      answer: `Pull request #${number} is open, with the result and its proof as the description.\n\nI follow its checks. The merge stays yours.`,
    },
    [`pull-${number}-passed`]: {
      ...opened,
      command: `gh pr checks ${number}`,
      result: "4 checks passed",
      answer: `Every check of pull request #${number} passed. You merge it on GitHub whenever you like.`,
    },
    [`pull-${number}-merged`]: {
      ...opened,
      command: `gh pr view ${number}`,
      result: "Merged into main",
      answer: `Pull request #${number} is merged into \`main\`. What you decided, the Plan and the proof stay with this task.`,
    },
  }
}

export const STORY_SESSIONS: Record<string, Scene> = {
  "payments-plan-last": {
    request: PAYMENTS_REQUEST,
    reads: ["docs/plans/no-double-charges/research/r1.md", "services/payments/src/charge.ts"],
    command: "qualitylayer question ask",
    result: "One question left",
    answer:
      "Seven of your answers settle most of the Plan. One thing only you can decide: when we may charge again after the bank stays silent.\n\nI draw the page as soon as I have it.",
  },
  "payments-plan-review": {
    request: PAYMENTS_REQUEST,
    reads: [PLAN, "artifacts/page-plan.html"],
    command: "qualitylayer gate open plan",
    result: "Codex reads the Plan",
    answer:
      "The page is drawn. Codex, from another vendor, reads the Plan before you do. I take what is right and answer the rest, then it is yours.",
    working: true,
    changed: [[PLAN, 168, 0]],
  },
  "payments-implement-start": {
    request: "Build the approved Plan against double charges.",
    reads: ["services/payments/src/charge.ts", "tests/payments/charge.test.ts"],
    command: "npm test -- tests/payments/charge.test.ts",
    result: "1 failing test, as written first: the retry sends a second charge",
    running: {
      edit: "services/payments/src/charge.ts",
      command: "npm test -- tests/payments/charge.test.ts",
    },
    answer:
      "The key of a payment is now saved with the order, before the bank hears of it.\n\nNow the retry has to send the same key. Its test in `tests/payments/charge.test.ts` fails, as it should for now.",
    working: true,
    changed: [
      ["services/payments/migrations/0142_payment_attempts.sql", 14, 0],
      ["services/payments/src/attempts.ts", 26, 0],
    ],
  },
  "payments-verify-rechecking": {
    request:
      "Send the email about a cancelled order at once. An hour later the customer has bought it elsewhere.",
    reads: ["services/payments/src/wait-limit.ts"],
    command: "npm test -- tests/payments/wait-limit.test.ts",
    result: "3 tests passed",
    answer:
      "The email now leaves the moment an order is cancelled, not with the hourly ones. The reviewer is checking that result again, and I am drawing the page to match; the other six results stand.",
    working: true,
  },
  "payments-approved": {
    request: "The change is approved.",
    reads: ["docs/plans/no-double-charges/03-verify.md"],
    command: "qualitylayer next",
    result: "Approved · nothing pushed",
    answer:
      "Your approval is recorded with the code it was for. Nothing is pushed yet: Create pull request shows the files, the branch and a description you can edit.",
  },
  "dates-plan": {
    request: "Show invoice dates in the customer's time zone.",
    reads: ["services/invoicing/src/pdf/header.ts", "apps/web/src/invoices/InvoicePage.tsx"],
    command: "qualitylayer gate open plan",
    result: "The Plan is ready for your approval",
    answer:
      "This is a small change: one function gives the date, and the page, the PDF and the email ask it. The Plan shows one invoice before and after.\n\nIt is small and touches no trust boundary, so the checks and pictures prove it.",
    changed: [[DATES, 44, 0]],
  },
  "dates-implement": {
    request: "Build the approved Plan.",
    reads: ["services/invoicing/src/dates.ts"],
    command: "npm test -- tests/invoicing/dates.test.ts",
    result: "2 tests passed",
    running: {
      edit: "apps/web/src/invoices/InvoicePage.tsx",
      command: "npm run typecheck",
    },
    answer:
      "The date is found where the customer is, and the PDF prints it. Now the invoice page shows the same date.",
    working: true,
    changed: [
      ["services/invoicing/src/dates.ts", 9, 0],
      ["services/invoicing/src/pdf/header.ts", 1, 1],
    ],
  },
  "dates-verify": {
    request: "Build the approved Plan.",
    reads: [DATES],
    command: "qualitylayer done",
    result: "214 of 372 test files",
    answer:
      "The page, the PDF and the email show the customer's own date, and I took a picture of each. The project's checks run on the finished code now.",
    working: true,
  },
  "dates-ready": {
    request: "Show me the finished change and its proof.",
    reads: [DATES],
    command: "qualitylayer done",
    result: "3 of 3 results proven · all checks passed",
    answer:
      "All three results are proven. The page, the PDF and the email show the customer's own date, and an account without a time zone keeps UTC and says so.",
  },
  "dates-approved": {
    request: "The change is approved.",
    reads: [DATES],
    command: "qualitylayer next",
    result: "Approved · nothing pushed",
    answer:
      "Your approval is recorded with the four files it was for. Create pull request is the next step, whenever you like.",
  },
  bug: {
    repo: "web",
    request: "Exports time out for large accounts.",
    reads: ["src/export/csv.ts", "src/export/read-orders.ts"],
    command: "npm test -- tests/export/large-export.test.ts",
    result: "1 failing test: 0 of 120,000 orders, closed after 30.0 s",
    answer:
      "I made it happen on the code as it is today: Harbor Supply's export is cut off after 30 seconds, and the file is empty. The failing test is in `tests/export/large-export.test.ts`.\n\nIs this the bug you meant? Nothing has been changed yet.",
    changed: [["tests/export/large-export.test.ts", 16, 0]],
  },
  "bug-cause": {
    repo: "web",
    request: "Yes, this is the bug. Find the cause.",
    reads: ["src/export/read-orders.ts", "src/export/csv.ts"],
    command: "npm run trace -- export --account harbor-supply",
    result: "120,000 questions to the database, one after the other",
    answer:
      "The export asks the database once for every order, and sends nothing until the file is ready. After 30 silent seconds the connection closes.\n\nThe fix asks for 1,000 orders at a time and sends each block right away. It is ready for your approval.",
  },
  "bug-fix": {
    repo: "web",
    request: "Build the approved fix.",
    reads: ["src/export/read-orders.ts"],
    command: "npm test -- tests/export/large-export.test.ts",
    result: "1 failing test, as before",
    running: {
      edit: "src/export/csv.ts",
      command: "npm test -- tests/export/large-export.test.ts",
    },
    answer:
      "The failing test stays in the project. Now the export reads 1,000 orders for each question and sends every block at once.",
    working: true,
    changed: [["src/export/read-orders.ts", 14, 2]],
  },
  "bug-verify": {
    repo: "web",
    request: "Check the fix.",
    reads: ["src/export/csv.ts"],
    command: "npm test -- tests/export/large-export.test.ts",
    result: "120,000 orders in 2.4 s",
    answer:
      "Harbor Supply's export finishes in 2.4 seconds as one complete file. The test that failed passes, small exports are as fast as before, and the columns are the same.\n\nIt is ready for your review.",
  },
  "bug-approved": {
    repo: "web",
    request: "The fix is approved.",
    reads: ["src/export/csv.ts"],
    command: "qualitylayer next",
    result: "Approved · nothing pushed",
    answer:
      "Your approval is recorded with the three files it was for. Create pull request is the next step, whenever you like.",
  },
  ...pullRequest(436),
  ...pullRequest(413),
  "review-running": {
    request: "Review https://github.com/acme/platform/pull/431",
    reads: ["src/billing/export/totals.ts", "src/billing/export/range.ts"],
    command: "gh pr diff 431",
    result: "6 files",
    answer:
      "Pull request #431 adds a CSV export of one account's usage. I read what it promises, run the project's checks, then a reviewer who has not seen my notes tries each promise.",
    working: true,
  },
  review: {
    request: "Review https://github.com/acme/platform/pull/431",
    reads: ["src/billing/export/totals.ts", "src/billing/export/range.ts"],
    command: "qualitylayer review save",
    result: "5 of 6 promises hold · all checks passed",
    answer:
      "Five of the six promises hold. An account without usage gets an error instead of a file: the average divides by zero in `src/billing/export/totals.ts`.\n\nThe page shows both findings and a comment you can edit. Nothing is posted until you press Post comment.",
  },
}
