// The demo's content for Verify of the task ("Usage-based billing"): its two files at each of
// Verify's modes, with the six lanes in the order they run (Project checks, Security scans and
// Security review together, then the Independent review with the Second opinion beside it, then Fix
// rounds).

import { EXIT_AMEND, EXIT_DONE, EXIT_STOP } from "../../../core/engine-client/contract.ts"
import type { VerificationRun } from "../../../core/review/screen-evidence.ts"
import type { TaskDetail } from "../../api.ts"
import { screenFile } from "../recorded-screens.ts"
import { setVerifyMode, verifyModeField } from "../verify-mode.ts"
import type { Area } from "./area.ts"
import { agentFilesThrough, TASK_AGENT_FILES, TASK_FILES } from "./documents.ts"
import { STRIPE_KEY } from "./implement.ts"
import { isLight, MOMENTS, type Moment } from "./moments.ts"
import { stepPage } from "./page.ts"
import { billingRows, checklistOf } from "./proof.ts"
import { toldMoment } from "./told.ts"
import {
  demoLanes,
  demoVerifyAgents,
  demoVerifyDocument,
  modeOf,
  reading,
  type VerifyDemoMode,
} from "./verify-docs.ts"

export { demoLanes, demoVerifyAgents, demoVerifyDocument }

type Mode = VerifyDemoMode

const REUSED_CHECKS = ["npm run typecheck", "npm run lint", "npm test"]

const MINUTE = 60_000

function demoCheckReceipt(mode: Mode): NonNullable<TaskDetail["verifyActivity"]> {
  const checked = { head: "a41c9e2", branch: "feat/usage-billing" }
  return {
    projectChecks: {
      at: Date.now() - 25 * MINUTE,
      checked,
      checkout: checked,
      commands: [
        ...REUSED_CHECKS.map((command) => ({ command, exit: 0, outcome: "passed" as const })),
        mode === "red"
          ? { command: "npm run build", exit: 1, outcome: "failed" }
          : { command: "npm run build", exit: 0, outcome: "passed" },
      ],
    },
  }
}

/** The question at `verify-asked`: what only the person can do, once everything else is done. */
const exitQuestion = (now: number): NonNullable<TaskDetail["question"]> => ({
  id: "verify-exit-1-1",
  number: 9,
  asked: now - 5 * MINUTE,
  question: `Only you can do this: ${STRIPE_KEY.what}. Is it done?`,
  choices: [
    { label: EXIT_DONE, detail: "Your agent checks it and goes on." },
    {
      label: EXIT_AMEND,
      detail: "Say in your words what finished means without it. It is checked against that.",
      words: true,
    },
    { label: EXIT_STOP, detail: "End the task here. Its files stay." },
  ],
  recommended: 0,
  grade: 1,
  why: [STRIPE_KEY.why, ...STRIPE_KEY.steps, "Never paste a key here."].join(" "),
})

/** The events of Verify at one mode, laid over the moment's task. */
function verifyEvents(task: TaskDetail, mode: Mode): Record<string, unknown>[] {
  const now = Date.now()
  const at = (ago: number) => now - ago * MINUTE
  const failed = (ago: number) => ({ event: "verify_result", passed: false, ts: at(ago) })
  const events: Record<string, unknown>[] = [
    ...task.events,
    {
      event: "stage",
      from: "implement",
      to: "verify",
      ts: at(mode === "yours" || mode === "rechecking" ? 135 : reading(mode) ? 45 : 70),
    },
  ]
  if (mode === "fixing") events.push(failed(40))
  if (mode === "asked")
    events.push(
      failed(70),
      { ...failed(30), budgeted: false },
      { event: "verify_exit", open: 1, ts: at(5) },
    )
  if (mode === "yours" || mode === "rechecking")
    events.push(
      failed(100),
      { event: "verify_result", passed: true, ts: at(30) },
      { event: "verify_ready", ts: at(29) },
    )
  if (mode === "rechecking") events.push({ event: "verify_reopened", ts: at(8) })
  return events
}

/** The screens the reviewer recorded in the run that passed: the ones the result page shows. */
export function demoVerificationRuns(moment: Moment): VerificationRun[] {
  const mode = modeOf(moment)
  const passed = MOMENTS[moment].stage === "shipped" || mode === "yours" || mode === "rechecking"
  if (!passed || moment === "verify-light-ready") return []
  return [
    {
      run: "it2",
      mode: "scripted",
      at: Date.now() - 30 * MINUTE,
      passed: true,
      files: (["account-built", "account-support"] as const).map((shot) => ({
        file: screenFile(shot),
        kind: "picture" as const,
        cites: "Done means 6, A6",
        at: Date.now() - 31 * MINUTE,
        step: "A6",
      })),
    },
  ]
}

/** The task's pages with Verify's file as it reads in this mode. */
const withVerifyPage = (task: TaskDetail, mode: VerifyDemoMode, light: boolean) =>
  task.pages?.map((page) =>
    page.step === "verify" ? stepPage("verify", demoVerifyDocument(mode, light)) : page,
  )

export const verify: Area = {
  documents: {
    // Past Verify (approved, its pull request) the file is the one the person approved.
    get [TASK_FILES.verify]() {
      return demoVerifyDocument(modeOf(toldMoment()) ?? "yours", isLight(toldMoment()))
    },
    get [TASK_AGENT_FILES.verify]() {
      return demoVerifyAgents(modeOf(toldMoment()) ?? "yours", isLight(toldMoment()))
    },
  },
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    const mode = modeOf(moment)
    if (mode === null)
      return MOMENTS[moment].stage === "shipped"
        ? { ...task, pages: withVerifyPage(task, "yours", false) }
        : task
    const light = isLight(moment)
    const displayedMode = mode === "red" ? "checking" : mode
    setVerifyMode(task, displayedMode)
    return {
      ...task,
      pages: withVerifyPage(task, mode, light),
      checklist: checklistOf(billingRows(moment), {
        rounds: reading(mode) ? 0 : 1,
      }),
      verifyLanes: demoLanes(mode, light),
      ...(reading(mode) && !light ? { verifyActivity: demoCheckReceipt(mode) } : {}),
      events: verifyEvents(task, mode),
      ...verifyModeField(displayedMode),
      ...(mode === "asked" ? { question: exitQuestion(Date.now()) } : {}),
      records: [
        "it1-acceptance.txt",
        "it1-acceptance-a1.txt",
        "it2-acceptance.txt",
        "checks-all.txt",
      ],
      agents: agentFilesThrough("verify"),
      reusedChecks: REUSED_CHECKS,
      evidence: (["account-built", "account-support"] as const).map((shot) =>
        screenFile(shot).slice("evidence/".length),
      ),
    }
  },
}
