// The steps every surface names the same way: the CLI's replies, the App, the phase texts, the docs
// and the website (which imports this file). Free of imports, so the browser bundles read it as it is.

export type FlowStepId = "plan" | "implement" | "verify"

export type FlowStep = {
  id: FlowStepId
  label: string
  /** One plain line on what happens in the step. */
  caption: string
  /** What the user does in it; null when the agents work on their own. */
  you: string | null
}

/** The three steps, in order, with the App Model's onboarding line for each. */
export const FLOW_STEPS: readonly FlowStep[] = [
  {
    id: "plan",
    label: "Plan",
    caption:
      "The agent reads the code and asks; you approve what will be built, once, before any code.",
    you: "Approve the Plan",
  },
  {
    id: "implement",
    label: "Implement",
    caption: "Agents split it into steps and build it test first.",
    you: null,
  },
  {
    id: "verify",
    label: "Verify",
    caption:
      "Agents check the change; you review it with the evidence for each point, then approve.",
    you: "Approve the change",
  },
]

/**
 * How many approval gates a task pauses at:
 * - `two-gates` (default): approve Plan before code, then approve the result in Verify.
 * - `verify-only`: draft Plan for transparency, auto-advance straight to Implement, review once in Verify.
 * - `autonomous`: plan, build, verify and fix end-to-end; review once in Verify, as `verify-only`.
 */
export type GateMode = "two-gates" | "verify-only" | "autonomous"
export const GATE_MODES: readonly GateMode[] = ["two-gates", "verify-only", "autonomous"]

/** What a command may set for one task: `none` also lets the finished change go without the person. */
export const TASK_GATES: readonly string[] = [...GATE_MODES, "none"]

export function gateModeOf(value: unknown): GateMode {
  return value === "verify-only" || value === "autonomous" ? value : "two-gates"
}

export const skipsPlanGate = (mode: GateMode): boolean =>
  mode === "verify-only" || mode === "autonomous"

/**
 * Whether the agents work on their own: Implement, and Verify while its mode is not `yours`. A
 * question asked meanwhile holds nothing (plan §3.6 point 10): the agents go on. While they work,
 * the person's follow-ups wait for their review and the agent's own question tool is held.
 */
export function isAutonomousBuildStage(stage: string, verifyMode?: string): boolean {
  if (stage === "implement") return true
  return stage === "verify" && verifyMode !== "yours"
}

/** The step a stage belongs to: a shipped build shows on Verify. */
export function flowStepOf(stage: string): FlowStepId | null {
  if (stage === "shipped") return "verify"
  return FLOW_STEPS.some((step) => step.id === stage) ? (stage as FlowStepId) : null
}

export type VerifyLaneId = "security" | "checks" | "scans" | "judge" | "second" | "fix"
