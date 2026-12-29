import type { Ctx, Result, ValidationError } from "../../ctx.ts"
import type {
  AgentUsage,
  CandidateProofDigest,
  ComponentCheckRecord,
  DeterministicEdgeFact,
  FactoryReviewAssignment,
  GateKey,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import type { BuildLog } from "../docs/build-log.ts"
import type { Outline } from "../docs/outline.ts"
import type { FactoryOutboxIntent } from "../factory-runtime/pin-store.ts"
import type { GateMode } from "../flow.ts"
import type { matchingStartRoute } from "../handoff/start.ts"
import type { Need } from "../need/need.ts"
import type { Move, MoveState } from "../next/moves.ts"
import type { NextPayload } from "../next/shared.ts"
import type { RepoRef } from "../paths.ts"
import type { Stage, TaskEvent } from "../task/stages.ts"
import type { Task } from "../task/store.ts"
import type { TaskFlow } from "../task-flow.ts"

export type SuiteFact = Extract<
  DeterministicEdgeFact,
  "suite.passed" | "suite.failed" | "suite.incomplete"
>

export type ReducerEvent =
  | { type: "follow_up" }
  | {
      type: "start"
      sessionId?: string | null
      sessionMode?: StageAttemptRecord["sessionMode"]
    }
  | {
      type: "stage.completed"
      attemptId: string
      fact?: DeterministicEdgeFact
      candidate?: CandidateProofDigest | null
      evidenceRefs?: readonly string[]
      telemetry?: Partial<StageAttemptRecord["telemetry"]>
    }
  | {
      type: "suite.completed"
      attemptId: string
      records: readonly ComponentCheckRecord[]
      /** The runner's own result: `suite.incomplete` goes on with a check recorded as not run. */
      fact: SuiteFact
      candidate: CandidateProofDigest
    }
  | {
      /** Results kept on the running attempt; the stage does not move. */
      type: "attempt.recorded"
      attemptId: string
      records?: readonly ComponentCheckRecord[]
      reviewAssignments?: readonly FactoryReviewAssignment[]
      candidate?: CandidateProofDigest
      output?: string
      usage?: AgentUsage
    }
  | {
      type: "reviews.completed"
      attemptId: string
      records?: readonly ComponentCheckRecord[]
      unambiguousFindings: number
      ambiguousFindings: number
      blocking: boolean
      candidate: CandidateProofDigest
      evidenceRefs?: readonly string[]
    }
  | {
      type: "gate.decided"
      gateKey: GateKey
      decision: "approved" | "changes-requested" | "skipped" | "declined" | "done"
      /** Passive `"chat"` decisions are strictly refused on factory gates! */
      decidedBy: "app" | "cli" | "parameter" | "chat"
      localOnly?: boolean
      remark?: string
    }
  | {
      type: "publish.confirm"
      attemptId: string
      gateId: string
      approvedHeadDigest: string
      outcome: "done" | "declined"
      decidedBy: "app" | "cli"
      prUrl?: string
    }
  | {
      type: "human.amend"
      reason: string
    }
  | {
      type: "recovery.resolve"
      attemptId: string
      /** `back` takes the round the limit stopped; `retry-stage` runs the stage again. */
      action: "retry-stage" | "resume" | "back" | "cancel"
    }

export type ReducerInput = {
  changedFiles?: readonly string[]
  repoRoot?: string
  baseRef?: string
  expectedRevision: number
  inputId: string
  event: ReducerEvent
}

export type ReducerResult =
  | {
      ok: true
      applied: boolean
      duplicate: boolean
      run: ResolvedFactoryRun
      intents: FactoryOutboxIntent[]
    }
  | {
      ok: false
      code: "not_found" | "conflict" | "rejected" | "invalid_graph"
      message: string
      currentRevision?: number
    }

/** The answers to the exit question, as it words them. */
export const EXIT_DONE = "It is done, go on"
export const EXIT_AMEND = "Change the agreed result"
export const EXIT_STOP = "Stop the task"

/** Verify waits: everything else is done, and only the person can do what is left. */
export type VerifyExit = {
  schema: 2
  /** The question's id, unique to this exit. */
  id: string
  at: number
  /** How many events the task had when the exit was written: only a later amendment ends it. */
  seen: number
  /** The needs it asks about, each as it stood then (`needKey`). */
  needs: string[]
}

/** What is open beside the task's step, for the compass. */
export type CompassOpen = {
  questions?: number
  /** The start's one question: where the person answers from now on (`chat_questions`). */
  place?: true
  findings?: number
}

/**
 * What the rest of QualityLayer asks its workflow engine. `#engine` in package.json names who
 * answers: src/core/engine/ in the released App, absent.ts in a copy built from the readable source.
 */
export type EngineAccess = {
  /** Why no task can start or move in this copy; null where the engine is. */
  engineMissing(): string | null
  /**
   * The factory run after an event. factory-runtime/reducer.ts refuses, records the person's
   * decision and checks the answer; the engine only says where the run goes.
   */
  reduce(
    run: ResolvedFactoryRun,
    event: ReducerEvent,
    now: number,
    files: readonly string[] | null,
  ): ReducerResult
  /** The stage an event moves a task to, or null when it is not legal there. */
  nextStage(task: { stage: Stage }, event: TaskEvent): Stage | null

  // The compass: where a task stands and what waits outside the App.
  moveStateOf(ctx: Ctx, task: Task): Promise<{ state: MoveState; open: CompassOpen }>
  messageOf(task: Task, state: MoveState, gateMode?: GateMode): string
  isWaitMove(move: Move): boolean
  outsideWaitOf(
    ctx: Ctx,
    task: Task,
    state: MoveState,
    gateMode: GateMode | undefined,
  ): { move: Move; message?: string; wait?: string } | null
  freshHandoverMessage(
    ctx: Ctx,
    task: Task,
    state: MoveState,
    chosen: ReturnType<typeof matchingStartRoute>,
  ): Promise<string | null>

  // The texts of a reply, as the agent gets them.
  fillTexts(value: unknown): unknown
  reportingTo(home: string, payload: NextPayload): NextPayload

  // Implement and the ship step: what the agent is handed.
  implementPayload(ctx: Ctx, task: Task, flow: TaskFlow, log: BuildLog): Promise<NextPayload>
  fixReply(ctx: Ctx, task: Task, flow: TaskFlow, log: BuildLog): Promise<NextPayload>
  gapsResolved(log: BuildLog, outline: Outline, task: Task, deferred?: ReadonlySet<string>): boolean
  adoptPlan(
    ctx: Ctx,
    repo: RepoRef,
    requested: string | null,
    free?: (task: Task) => Promise<Result<unknown>>,
  ): Promise<Result<boolean>>
  shippedPayload(ctx: Ctx, task: Task): Promise<NextPayload>

  // Verify: its rounds, its record and its exit.
  runVerify(ctx: Ctx, task: Task, control: string): Promise<Result<NextPayload>>
  checksFirst(ctx: Ctx, task: Task): Promise<NextPayload>
  finalPayload(ctx: Ctx, task: Task): Promise<NextPayload>
  verifyRecordErrors(ctx: Ctx, task: Task): Promise<ValidationError[]>
  pendingExit(ctx: Ctx, task: Task): Promise<VerifyExit | null>
  exitQuestion(exit: VerifyExit, needs: readonly Need[]): Record<string, unknown>
}
