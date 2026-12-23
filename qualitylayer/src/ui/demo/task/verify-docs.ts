// Verify-step lanes and Markdown document builders for the demo task (task/verify.ts).

import {
  type LaneRow,
  type LaneState,
  laneResult,
  stageRows,
  stagesText,
} from "../../../core/pages/lanes.ts"
import { demoDescription } from "./description.ts"
import {
  LIGHT_FIX_ROUNDS,
  LIGHT_SECOND,
  LIGHT_SECURITY,
  lightChecks,
  lightLanes,
  lightProof,
} from "./light.ts"
import { atReview, type Moment } from "./moments.ts"
import { billingRows, OPEN_POINT, OPEN_WORDS } from "./proof.ts"
import { DEMO_WHY } from "./walkthrough.ts"

/** Verify's modes as the demo draws them; `red` is checking with a red project check. */
export type VerifyDemoMode = "checking" | "red" | "fixing" | "asked" | "yours" | "rechecking"
type Mode = VerifyDemoMode

const MODE_BY_MOMENT: Partial<Record<Moment, Mode>> = {
  "verify-checking": "checking",
  "verify-light": "checking",
  "verify-red": "red",
  "verify-fixing": "fixing",
  "verify-asked": "asked",
  "verify-rechecking": "rechecking",
}

export const modeOf = (moment: Moment): Mode | null =>
  MODE_BY_MOMENT[moment] ?? (atReview(moment) ? "yours" : null)

/** The agents are still checking: the first judgement, with or without a red check. */
export const reading = (mode: Mode): boolean => mode === "checking" || mode === "red"

const SECURITY: LaneRow = {
  id: "security",
  who: "a fresh agent · read-only",
  state: "done",
  result: laneResult("done", ["1 high fixed", "2 minor"]),
  why: "Runs because the change adds a Finance-only switch and reads account data.",
}
const CHECKS_PASSED: LaneRow = {
  id: "checks",
  who: "QualityLayer itself · no agent",
  state: "done",
  result: laneResult("done", ["372 test files pass"]),
}
const CHECKS_RED: LaneRow = {
  id: "checks",
  who: "QualityLayer itself · no agent",
  state: "done",
  result: laneResult("done", ["1 red before this change", "4 checks"]),
}
/** `?scans=off` (or Settings › Security scans Off): the lane says so and no scanner ran. */
const scansOff = (): boolean =>
  typeof location !== "undefined" && new URLSearchParams(location.search).get("scans") === "off"

const SCANS_WHO = "QualityLayer itself · no agent"
const SCANS_PASSED: LaneRow = {
  id: "scans",
  who: SCANS_WHO,
  state: "done",
  result: laneResult("done", ["nothing blocking"]),
}
const SCANS_OFF: LaneRow = {
  id: "scans",
  who: SCANS_WHO,
  state: "skipped",
  result: laneResult("not run", ["off in Settings"]),
  why: "Off in Factories › Standard › Security scans.",
}

/** The scanners' lines under `## Commands`, one per scanner, as `qualitylayer check` writes them. */
function scanLines(): string {
  return [
    "- scans · a41c9e2 · Betterleaks 1.9.0 · secrets · 38 files · none found",
    "- scans · a41c9e2 · OSV-Scanner 2.7.0 · dependencies · 1 file · none found",
    "- scans · a41c9e2 · OpenGrep 1.31.0 · code · 58 files · none found",
    "- scans · a41c9e2 · zizmor 1.31.1 · workflows · not needed · no changed GitHub workflow",
  ].join("\n")
}

const JUDGE = "Claude Code · Opus 5.6 · never saw the build"
const SECOND = "Codex · GPT-6.3 Astra · another vendor"
const SECOND_WHY =
  "Runs because every request passes through the meter and the backfill rewrites history."
const FIXER = "the build session"

/** The judge's lane at each mode. */
const JUDGE_LANE: Record<Mode, Omit<LaneRow, "id" | "who">> = {
  checking: { state: "running", result: laneResult("running", ["result 4 of 6"]) },
  red: { state: "running", result: laneResult("running", ["result 4 of 6"]) },
  fixing: {
    state: "running",
    result: laneResult("running", [`result ${OPEN_POINT}, after the fix`]),
  },
  asked: { state: "fail", result: laneResult("fail", ["5 of 6 results proven"]) },
  rechecking: {
    state: "running",
    result: laneResult("running", [`result ${OPEN_POINT}, after your comment`]),
  },
  yours: {
    state: "done",
    result: laneResult("done", ["6 of 6 results proven"]),
  },
}

/** The fix rounds' lane at each mode. */
const FIX_LANE: Record<Mode, Omit<LaneRow, "id" | "who">> = {
  checking: { state: "waiting", result: "" },
  red: { state: "waiting", result: "" },
  fixing: { state: "done", result: laneResult("done", ["1 round"]) },
  asked: { state: "fail", result: laneResult("fail", ["2 rounds"]) },
  rechecking: { state: "done", result: laneResult("done", ["1 recheck"]) },
  yours: { state: "done", result: laneResult("done", ["1 recheck"]) },
}

/** The six lanes as the document writes them at each mode. */
export function demoLanes(mode: VerifyDemoMode, light = false): LaneRow[] {
  if (light) return lightLanes(scansOff())
  const judge: LaneRow = { id: "judge", who: JUDGE, ...JUDGE_LANE[mode] }
  const second: LaneRow = reading(mode)
    ? {
        id: "second",
        who: SECOND,
        state: "running",
        result: laneResult("running", ["reading the diff"]),
        why: SECOND_WHY,
      }
    : {
        id: "second",
        who: SECOND,
        state: "done",
        result: laneResult("done", ["4 findings, 3 taken"]),
        why: SECOND_WHY,
      }
  const fix: LaneRow = { id: "fix", who: FIXER, ...FIX_LANE[mode] }
  const scans = scansOff() ? SCANS_OFF : SCANS_PASSED
  return [mode === "red" ? CHECKS_RED : CHECKS_PASSED, scans, SECURITY, judge, second, fix]
}

const FIX_ROUNDS: Record<Mode, string> = {
  checking: "- Round 1 · being checked",
  red: "- Round 1 · being checked",
  fixing: [
    "- Round 1 · the build session fixed the late email",
    `- Recheck · point ${OPEN_POINT} being checked`,
  ].join("\n"),
  asked: [
    "- Round 1 · the build session changed when the email is sent",
    `- Round 2 · point ${OPEN_POINT} still open`,
  ].join("\n"),
  rechecking: [
    "- Round 1 · the build session fixed the late email",
    "- Recheck · everything checked passed",
    `- Your comment · point ${OPEN_POINT} being rechecked`,
  ].join("\n"),
  yours: [
    "- Round 1 · the build session fixed the late email",
    "- Recheck · everything checked passed",
  ].join("\n"),
}

/** The moment a mode stands for, so the results read their state at it. */
const MOMENT_OF: Record<Mode, Moment> = {
  checking: "verify-checking",
  red: "verify-red",
  fixing: "verify-fixing",
  asked: "verify-asked",
  rechecking: "verify-rechecking",
  yours: "verify",
}

/** The words in the Proof column of one result, and its status word. */
const cells = (state: string, n: number): [proof: string, status: string] =>
  state === "failed"
    ? [OPEN_WORDS, "failed"]
    : state === "checking"
      ? ["the Independent review is on it", "checking"]
      : [`acceptance A${n}`, "passed"]

/** Done means, checked: each result with what proved it. */
const proofTable = (moment: Moment): string =>
  [
    "| Done means | Proof | |",
    "|---|---|---|",
    ...billingRows(moment).map(({ point, title, state }) => {
      const [proof, status] = cells(state, point)
      return `| ${point}. ${title} | ${proof} | ${status} |`
    }),
  ].join("\n")

/** The people's *Done means* while the agents check: one line per result, as far as it ran. */
const pointLines = (moment: Moment): string =>
  billingRows(moment)
    .map(({ point, title, state }) => `${point}. **${title}** ${cells(state, point)[1]}.`)
    .join("\n")

/** The judge's blocks under Verification, one per judgement. */
function verificationBlocks(mode: Mode): string {
  const block = (n: number, result: string) => `### Iteration ${n}\n\n**Result:** ${result}\n`
  const failed = (n: number) => block(n, `fail · point ${OPEN_POINT} · Passed: 5`)
  if (reading(mode)) return block(1, "running · point 4 of 6")
  if (mode === "fixing") return [failed(1), block(2, `running · point ${OPEN_POINT}`)].join("\n")
  if (mode === "asked") return [failed(1), failed(2)].join("\n")
  return [failed(1), block(2, "pass · Passed: 6")].join("\n")
}

/** The recheck's own stage, which no lane owns. */
const RECHECK: Record<Mode, { state: LaneState; result: string }> = {
  checking: { state: "waiting", result: "" },
  red: { state: "waiting", result: "" },
  fixing: { state: "running", result: `point ${OPEN_POINT}` },
  asked: { state: "fail", result: `point ${OPEN_POINT} still open` },
  rechecking: { state: "running", result: `point ${OPEN_POINT}` },
  yours: { state: "done", result: "everything checked passed" },
}

const stages = (mode: Mode, light: boolean): string =>
  stagesText(
    stageRows(demoLanes(mode, light), light ? { state: "waiting", result: "" } : RECHECK[mode]),
  )

/** The Checks as they ended, for the pull request's body. */
export const finalStages = (): string => stages("yours", false)

/**
 * 03-verify.md at one mode: the pull request description once the change is the person's, and
 * before that what the agents have written so far (Why, Done means as far as it ran, the Checks).
 */
export function demoVerifyDocument(mode: Mode, light = false): string {
  if (!light && (mode === "yours" || mode === "rechecking"))
    return demoDescription(stages(mode, light))
  return `# Usage-based billing

## Why

${DEMO_WHY}

## Code

<!-- ql:code -->
Being checked · the agents judge every point before the change is yours
<!-- /ql:code -->

## Done means

<!-- ql:acceptance -->
${light ? lightProof("verify-light") : pointLines(MOMENT_OF[mode])}
<!-- /ql:acceptance -->

## Checks

<!-- ql:stages -->
${stages(mode, light)}
<!-- /ql:stages -->

## Ship

<!-- ql:ship -->
Not shipped yet. Branch \`feat/usage-billing\`.
<!-- /ql:ship -->
`
}

/** What the fix round works from, at one mode. */
const FIX_ROUND: Record<Mode, string> = {
  checking: "Not judged yet.",
  red: "Not judged yet.",
  fixing: "Nothing open yet: the recheck is reading the points the fix reached.",
  asked: `- **Point ${OPEN_POINT}.** ${OPEN_WORDS}.`,
  rechecking: `- **Point ${OPEN_POINT}.** Your comment: send the email at 100 % at once. The fix is being rechecked.`,
  yours: "Nothing to fix: every point passes.",
}

const SHIP_STEPS = `## Ship steps

Branch \`feat/usage-billing\` into \`main\`. The push, the merge and the deploy stay with the release session.
`

const FULL_SECURITY = `### Security

**Result:** fixes needed · 1 high, 2 medium
- [x] S1 high · apps/admin/src/accounts/billing-mode.ts:88 · support staff could switch the billing mode · fix: require Finance
- S2 medium · services/billing/src/export.ts:40 · the usage export link carries the account id · listed
- S3 medium · jobs/backfill/src/read-logs.ts:61 · the replay job reads the logs with a broad bucket role · listed

### Security re-check

**Result:** done · S1 is fixed`

const FULL_SECOND =
  "**Second opinion · Codex, GPT-6.3 Astra** · 4 findings: 3 fixed and checked, 1 kept.\n- A retry after the window closed was counted twice · Taken: the ledger key includes the request id\n- A passing test mirrors the pricing table it covers · Taken: it now asserts the published tiers\n- A plan change in mid-month rounds half a cent down · Taken: it keeps the exact amount until the invoice line\n- The gateway reads the plan on every request · Kept: the plan is cached for 60 seconds"

/** agents/03-verify.md at one mode, in the contract's order. */
export function demoVerifyAgents(mode: Mode, light = false): string {
  const checks = light
    ? lightChecks(scansOff())
    : `- all · a41c9e2 · \`npm test\` · exit 0 · 612.4s
- all · a41c9e2 · \`npm run typecheck\` · exit 0 · 18.0s · reused
- all · a41c9e2 · \`cd services/billing && npx vitest run src/pricing.test.ts src/outbox.test.ts\` · exit 0 · 8.6s · reused${scansOff() ? "" : `\n${scanLines()}`}`
  const iterations = light
    ? "### Iteration 1\n\n**Result:** running · point 2 of 3\n"
    : verificationBlocks(mode)
  const ship = mode === "yours" || mode === "rechecking" ? `\n${SHIP_STEPS}` : ""
  return `# For agents: what was checked and what ships

## For the fix round

<!-- ql:fix-round -->
${light ? FIX_ROUND.checking : FIX_ROUND[mode]}
<!-- /ql:fix-round -->

## Done means, checked

<!-- ql:proof -->
${light ? lightProof("verify-light") : proofTable(MOMENT_OF[mode])}
<!-- /ql:proof -->

## Findings

<!-- ql:findings -->
None.
<!-- /ql:findings -->

## Commands

<!-- ql:checks -->
${checks}
<!-- /ql:checks -->

## Security

${light ? LIGHT_SECURITY : FULL_SECURITY}

## Second opinion

<!-- ql:reviews -->
${light ? LIGHT_SECOND : FULL_SECOND}
<!-- /ql:reviews -->

## Fix rounds

<!-- ql:fix-rounds -->
${light ? LIGHT_FIX_ROUNDS : FIX_ROUNDS[mode]}
<!-- /ql:fix-rounds -->

## Verification

${iterations}${ship}`
}
