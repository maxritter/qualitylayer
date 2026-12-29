// The transition table, free of imports so the CLI and the App's browser bundle read the very same
// data. The step track and every command's moves are readings of this one table.

export type Stage = "chat" | "plan" | "implement" | "verify" | "shipped" | "abandoned"

export type TaskEvent =
  | "workflow_started"
  /** The task was handed back as a plain prompt, its Plan file and the prompt preserved. */
  | "handed_back"
  /**
   * A new task started from the person's own plan (`task start --from-plan`): its original is kept
   * beside the task and the Plan maps it. Legal only with that original and its record (machine.ts).
   */
  | "plan_adopted"
  | "gate_approved"
  | "tasks_complete"
  /** The agent says the build is ready; unticked cards become open items in Verify. */
  | "work_deferred"
  | "user_abandoned"
  /**
   * A follow-up fix on a shipped task whose pull request is still open: the build reopens at Implement
   * and goes through Verify again before it ships once more.
   */
  | "follow_up"

/** The failed judgements so far, those before the last pass, and whether that pass stands. */
type Rounds = { judgeRuns: number; before: number; passStands: boolean }
const START: Rounds = { judgeRuns: 0, before: 0, passStands: false }

function roundStep(r: Rounds, event: Record<string, unknown>): Rounds {
  switch (event.event) {
    // Straight after a pass it undoes that pass (its count is spent again); withdrawn again with no
    // pass between (no independent reviewer), each is one more failed judgement.
    case "verify_withdrawn":
      return { ...r, judgeRuns: (r.passStands ? r.before : r.judgeRuns) + 1, passStands: false }
    case "verify_result":
      return event.passed === true
        ? { judgeRuns: 0, before: r.judgeRuns, passStands: true }
        : { ...r, judgeRuns: r.judgeRuns + (event.budgeted !== false ? 1 : 0), passStands: false }
    case "plan_amended":
      return event.by === "user" ? START : r
    default:
      return r
  }
}

/**
 * The failed judgements since the latest pass or the person's amendment, read from the task's events
 * (the record, so a crash loses nothing). An environment block spends none; a pass the final full
 * check then failed (`verify_withdrawn`) counts as one more.
 */
export const fixRoundsOf = (
  events: readonly Record<string, unknown>[],
): Pick<Rounds, "judgeRuns"> =>
  events.reduce<Rounds>((rounds, event) => roundStep(rounds, event), START)

/**
 * What Verify is doing, read from the task's events like the rounds above:
 * - `checking`: no judgement stands and none failed last (the first check, or after the person's
 *   amendment or their request that an earlier stage took up);
 * - `fixing`: the last judgement failed;
 * - `asked`: only the person can do what is left, and the exit question is theirs;
 * - `yours`: the last judgement passed and stands, so the person reviews;
 * - `rechecking`: a pass stood, then the person's comment or a moved base reopened it; their approval still saves.
 */
export type VerifyMode = "checking" | "fixing" | "asked" | "yours" | "rechecking"

function reopensVerifyReview(event: Record<string, unknown>): boolean {
  if (event.event === "verify_reopened") return true
  if (event.event !== "gate_settled") return false
  return event.target === "final" && event.decision === "changes"
}

export function verifyModeOf(
  events: readonly Record<string, unknown>[],
  openExit: boolean,
): VerifyMode {
  if (openExit) return "asked"
  let mode: VerifyMode = "checking"
  for (const event of events) {
    if (event.event === "verify_result") mode = event.passed === true ? "yours" : "fixing"
    else if (event.event === "verify_withdrawn") mode = "fixing"
    // The person sent the change back to an earlier stage: the next Verify checks it from the start.
    else if (event.event === "gate.decided" && event.from === "verify" && event.to !== "shipped")
      mode = "checking"
    else if (mode === "yours" && reopensVerifyReview(event)) mode = "rechecking"
    else if (event.event === "plan_amended" && event.by === "user") mode = "checking"
  }
  return mode
}

type Table = Record<Stage, Partial<Record<TaskEvent, Stage>>>

/**
 * Plan → Implement → Verify. The Plan's approval starts the build; the build's end starts Verify; the
 * final approval ships. Nothing Verify finds sends a task back: what it does is its mode
 * (`verifyModeOf`). Only the person's request for changes does, where the task's factory names an
 * earlier stage for it (return-for-changes.ts).
 */
export const transitions: Table = {
  chat: { workflow_started: "plan", plan_adopted: "plan", user_abandoned: "abandoned" },
  plan: { gate_approved: "implement", handed_back: "abandoned", user_abandoned: "abandoned" },
  implement: { tasks_complete: "verify", work_deferred: "verify", user_abandoned: "abandoned" },
  verify: { gate_approved: "shipped", user_abandoned: "abandoned" },
  shipped: { follow_up: "implement" },
  abandoned: {},
}

export const TERMINAL_STAGES: readonly Stage[] = ["shipped", "abandoned"]

/** Every stage in the order a task can reach it, for ranking copies of one task. */
export const STAGE_ORDER: readonly Stage[] = [
  "chat",
  "plan",
  "implement",
  "verify",
  "shipped",
  "abandoned",
]
