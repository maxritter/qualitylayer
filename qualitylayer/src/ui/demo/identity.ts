import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import type { TaskSummary } from "../api.ts"

export const DEMO_TASK_ID = "platform~demo"
/** The hourly report whose page the demo holds. */
export const REPORT_RUN = "demo-run-report"

type Factory = Pick<
  TaskSummary,
  | "factoryId"
  | "displayName"
  | "source"
  | "stageCount"
  | "isClassic"
  | "isDefaultStandard"
  | "factory"
>

/** The demo's tasks run on Standard, as the server says it of a new task (`server/api-summary.ts`). */
export const ON_STANDARD: Factory = {
  factoryId: STANDARD_FACTORY_ID,
  displayName: "Standard",
  source: "builtin",
  stageCount: 3,
  isClassic: false,
  isDefaultStandard: true,
  factory: { id: STANDARD_FACTORY_ID, name: "Standard", runId: "demo-run-standard" },
}

/** A Chat, a review on its own and a task of the earlier workflow run on no factory. */
export const NO_FACTORY: Factory = {
  factoryId: null,
  displayName: "Classic",
  source: null,
  isClassic: true,
  isDefaultStandard: false,
  factory: undefined,
}

/** Keep published example links while giving the App its real project/task identity. */
export const demoTaskHash = (hash: string): string =>
  hash.replace(/^#\/task\/demo(?=\/|$)/, `#/task/${DEMO_TASK_ID}`)
