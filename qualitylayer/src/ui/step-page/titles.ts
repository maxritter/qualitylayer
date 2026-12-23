// Each step page's title: the question the page answers, the same on every task. The task's own name
// stands in the header; a document's title stays in the file and the Reader.

import { FLOW_STEPS, type FlowStepId } from "../../core/flow.ts"

export const STEP_TITLES = Object.fromEntries(
  FLOW_STEPS.map((step) => [step.id, step.label]),
) as Readonly<Record<FlowStepId, string>>
