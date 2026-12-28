// Verify's people file of the demo task (`03-verify.md`), written as the pull request description:
// Why, Code, Diagrams, Interface, Done means as it ran, the Checks as they ended, Changed from the
// Plan and Ship. The sections below Why are QualityLayer's, written here by the real writers from the
// same walkthrough the review page draws (`walkthrough.ts`). The pull request itself is written from the
// result page (`../stop-description.ts`).

import { acceptanceMarkdown } from "../../../core/pages/sections/review.ts"
import { BEFORE_MERGE, DEMO_SECURITY, DEMO_WHY, demoWalkthrough } from "./walkthrough.ts"

/** The finished description, with the Checks section (`ql:stages`) the caller writes for its moment. */
export function demoDescription(checks: string): string {
  const walk = demoWalkthrough()
  return `# Usage-based billing

## Why

${DEMO_WHY}

- Each API request is counted once, at the gateway.
- Invoices show usage lines, priced by tier; seat invoices stay as they are.
- Finance switches one account at a time and sees both invoices first.
- Customers see their use against a limit they set and get an email at 80 % and at 100 %.

## Code

<!-- ql:code -->
All ${walk.points.length} points pass · ${walk.totals.commits} commits · Security: ${DEMO_SECURITY.length} findings
<!-- /ql:code -->

## Diagrams

${walk.changed}

## Interface

- **Finance switches an account.** Both invoices side by side, the reason and the audit log are as you approved them.
- **Customers see their use.** The Plan and limits page shows the use, the limit and the notice at 80 %.

## Before you merge

${BEFORE_MERGE.map((note) => `- ${note}`).join("\n")}

## Done means

<!-- ql:acceptance -->
${acceptanceMarkdown(walk.acceptance)}
<!-- /ql:acceptance -->

## Checks

<!-- ql:stages -->
${checks}
<!-- /ql:stages -->

## Changed from the Plan

<!-- ql:risk -->
No file outside the task cards, no amendment to the approved Plan.
<!-- /ql:risk -->

## Ship

<!-- ql:ship -->
Not shipped yet. Branch \`feat/usage-billing\`.
<!-- /ql:ship -->
`
}
