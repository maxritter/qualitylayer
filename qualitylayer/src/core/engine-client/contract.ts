import type { Ctx, Result } from "../../ctx.ts"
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
import type { GateMode } from "../flow.ts"
import type { Move, MoveState } from "../next/moves.ts"
import type { NextPayload } from "../next/shared.ts"
import type { RepoRef } from "../paths.ts"
import type { Stage, TaskEvent } from "../task/stages.ts"
import type { Task } from "../task/store.ts"

export type SuiteFact = Extract<
  DeterministicEdgeFact,
  "suite.passed" | "suite.failed" | "suite.incomplete"
>

/** One of a factory's ways in words, as whoever ended the stage named it, and why. */
export type Way = { to: string; why: string }

export type ReducerEvent =
  | { type: "follow_up" }
  | {
      /** Without `way` a run whose start is a choice waits before its first stage. */
      type: "start"
      way?: Way
      sessionId?: string | null
      sessionMode?: StageAttemptRecord["sessionMode"]
    }
  | {
      type: "stage.completed"
      attemptId: string
      way?: Way
      fact?: DeterministicEdgeFact
      candidate?: CandidateProofDigest | null
      evidenceRefs?: readonly string[]
      telemetry?: Partial<StageAttemptRecord["telemetry"]>
    }
  | {
      type: "suite.completed"
      attemptId: string
      way?: Way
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
      way?: Way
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
  /** What the task is now, for the conditions that ask. */
  taskType?: ResolvedFactoryRun["taskType"]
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
    }
  | {
      ok: false
      code: "not_found" | "conflict" | "rejected" | "invalid_graph"
      message: string
      currentRevision?: number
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
  freshHandoverMessage(ctx: Ctx, task: Task, state: MoveState): Promise<string | null>

  // The texts of a reply, as the agent gets them.
  fillTexts(value: unknown): unknown
  reportingTo(home: string, payload: NextPayload): NextPayload

  // Implement and the ship step: what the agent is handed.
  adoptPlan(
    ctx: Ctx,
    repo: RepoRef,
    requested: string | null,
    free?: (task: Task) => Promise<Result<unknown>>,
  ): Promise<Result<boolean>>
  shippedPayload(ctx: Ctx, task: Task): Promise<NextPayload>

  // Verify: its rounds, its record and its exit.
}
