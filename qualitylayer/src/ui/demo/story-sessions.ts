// What the agent's session says at the places a story passes through between the demo's main moments, and in its
// smaller stories: the bug, the small change and the review. Written for the demo; nothing here ran.

import type { Scene } from "./gallery-conversation.ts"

const PLAN = "docs/plans/usage-based-billing/01-plan.md"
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
  "billing-plan-last": {
    request: "Turn the answers and the reading into a Plan I can approve.",
    reads: ["docs/plans/usage-based-billing/research/r1.md", "services/billing/src/limits.ts"],
    command: "qualitylayer question ask",
    result: "One question left",
    answer:
      "Seven of your answers settle most of the Plan. One thing only you can decide: what happens to a customer who reaches their limit.\n\nI draw the page as soon as I have it.",
  },
  "billing-plan-review": {
    request: "Turn the answers and the reading into a Plan I can approve.",
    reads: [PLAN, "artifacts/page-plan.html"],
    command: "qualitylayer plan draft",
    result: "Codex reads the Plan",
    answer:
      "The page is drawn. Codex, from another vendor, reads the Plan before you do. I take what is right and answer the rest, then it is yours.",
    working: true,
    changed: [[PLAN, 168, 0]],
  },
  "billing-implement-start": {
    request: "Build the approved usage-billing Plan.",
    reads: ["services/ledger/src/write-once.ts", "tests/ledger/usage-entry.test.ts"],
    command: "npm test -- tests/ledger/usage-entry.test.ts",
    result: "1 failing test, as written first: a total is not stored yet",
    running: {
      edit: "services/ledger/src/usage-entry.ts",
      command: "npm test -- tests/ledger/usage-entry.test.ts",
    },
    answer:
      "The gateway counts each request, and the counts add up every five minutes.\n\nNow keeping each total in the ledger. The failing test comes first in `tests/ledger/usage-entry.test.ts`.",
    working: true,
    changed: [
      ["services/gateway/src/middleware.ts", 7, 0],
      ["services/aggregator/src/window.ts", 26, 0],
    ],
  },
  "billing-verify-rechecking": {
    request:
      "Send the email at 100 % at once. Five minutes late is too late when the API is about to stop.",
    reads: ["services/billing/src/alerts.ts"],
    command: "npm test -- tests/billing/alerts.test.ts",
    result: "3 tests passed",
    answer:
      "The email at 100 % now leaves the moment the limit is reached. The reviewer is checking that result again, and I am drawing the page to match; the other five results stand.",
    working: true,
  },
  "billing-approved": {
    request: "The change is approved.",
    reads: ["docs/plans/usage-based-billing/03-verify.md"],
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
      "This is a small change: one function gives the date, and the page, the PDF and the email ask it. The Plan shows one invoice before and after.\n\nOne independent reviewer checks its three results.",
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
    request: "Check the finished change against the three results we agreed.",
    reads: [DATES],
    command: "qualitylayer verify",
    result: "Project checks passed",
    answer:
      "The first result is proven: an invoice made at 5:00 in Tokyo on 1 November says 1 November. The reviewer is comparing the page, the PDF and the email.",
    working: true,
  },
  "dates-ready": {
    request: "Show me the finished change and its proof.",
    reads: [DATES],
    command: "qualitylayer gate open final",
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
  ...pullRequest(412),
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
