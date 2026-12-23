// `#engine` in a copy built from the readable source: tasks cannot start or move there. What reads
// a task keeps working and names no move; everything else refuses with the one sentence.

import { err, type Result } from "../../ctx.ts"
import type { EngineAccess } from "./contract.ts"

export const NO_ENGINE =
  "This copy was built from source without the workflow engine. The released App has it: https://qualitylayer.dev/download"

const refuse = async (): Promise<Result<never>> =>
  err({ code: "workflow_unavailable", message: NO_ENGINE })

const stop = (): never => {
  throw new Error(NO_ENGINE)
}
const stopLater = async (): Promise<never> => stop()

const access: EngineAccess = {
  engineMissing: () => NO_ENGINE,
  reduce: () => ({ ok: false, code: "rejected", message: NO_ENGINE }),
  nextStage: stop,

  // A stage with no moves, so a reader sees the task and is offered nothing it cannot do.
  moveStateOf: async () => ({ state: { stage: "shipped", done: true }, open: {} }),
  messageOf: () => NO_ENGINE,
  isWaitMove: () => false,
  outsideWaitOf: () => null,
  freshHandoverMessage: async () => null,

  fillTexts: (value) => value,
  reportingTo: (_home, payload) => payload,

  implementPayload: stopLater,
  fixReply: stopLater,
  gapsResolved: stop,
  otherWork: stopLater,
  adoptPlan: refuse,
  shippedPayload: stopLater,

  runVerify: refuse,
  checksFirst: stopLater,
  finalPayload: stopLater,
  verifyRecordErrors: stopLater,
  pendingExit: stopLater,
  currentFacts: stopLater,
  keepHolds: stopLater,
  exitPick: stop,
  pickOf: stop,
  explicitKeep: stop,
  exitQuestion: stop,
  exitQuestionNow: stopLater,
  answerMove: stop,
}

export const {
  engineMissing,
  reduce,
  nextStage,
  moveStateOf,
  messageOf,
  isWaitMove,
  outsideWaitOf,
  freshHandoverMessage,
  fillTexts,
  reportingTo,
  implementPayload,
  fixReply,
  gapsResolved,
  otherWork,
  adoptPlan,
  shippedPayload,
  runVerify,
  checksFirst,
  finalPayload,
  verifyRecordErrors,
  pendingExit,
  currentFacts,
  keepHolds,
  exitPick,
  pickOf,
  explicitKeep,
  exitQuestion,
  exitQuestionNow,
  answerMove,
} = access
