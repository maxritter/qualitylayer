import type { Ctx, Result, ValidationError } from "../../ctx.ts"
import type {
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
import type { Move, MoveState } from "../next/moves.ts"
import type { NextPayload } from "../next/shared.ts"
import type { OpenItem } from "../open-items.ts"
import type { RepoRef } from "../paths.ts"
import type { AnsweredQuestion } from "../task/question.ts"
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
      type: "candidate.invalidated"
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

export type ExitReason =
  | "fix_cap"
  | "environment"
  | "check_budget"
  | "person_needed"
  | "release_wait"
  | "red_base"
  | "red_check"

/** The three answers, as the question words them. The labels are how an answer is recognised. */
export const EXIT_AMEND = "Change the agreed result"
export const EXIT_ROUND = "One more fix round"
export const EXIT_STOP = "Stop the task"
/** Offered when a red project check is open: the person's own authority to review the change with it red. */
export const EXIT_KEEP = "Keep it red and review it"

export const SAYS: Record<ExitReason, string> = {
  fix_cap: "This earlier Verify exit still has open findings.",
  environment: "What still fails is blocked by the environment, not by the code.",
  check_budget: "A project check ran out of its time budget, so it proves nothing yet.",
  person_needed: "Something only the person can do is still open.",
  release_wait: "The release these checks need cannot be redeployed from here.",
  red_base:
    "A project check is red here and on the base too, but its failing tests cannot be matched by name, so only the person can say whether this task broke it.",
  red_check: "A project check is still red with no change since the reviewer's pass was withdrawn.",
}

/** What a Keep answer covers. */
export type KeepFacts = { revision: string; checks: { command: string; fresh: string[] }[] }

export type VerifyExit = {
  schema: 1
  /** The question's id, unique to this exit. */
  id: string
  reason: ExitReason
  at: number
  iteration: number
  /** How many events the task had when the exit was written: only later ones answer it. */
  seen: number
  rounds: { done: number; allowed?: number }
  /** Whether a fix round has anything to fix: the last judgement failed. */
  fixable: boolean
  /**
   * Set when red project checks are the only open points, so the person may choose to keep them red:
   * the revision and the checks (with the tests that are new) that a Keep answer covers. A change to
   * any of it makes the answer a new decision.
   */
  red?: KeepFacts
  /** The needs that were open when an environment exit was written: done, they lift it. */
  needs?: string[]
  /** The first open points; `total` counts them all. */
  items: Pick<OpenItem, "id" | "source" | "text" | "said">[]
  total: number
}

export type ExitAnswer = Pick<AnsweredQuestion, "choice" | "words" | "via" | "kind">
/** The exit choice an answer picked (`label`), the person's words for a change, or null: unresolved. */
export type ExitPick = { label: string; words?: string } | null

/** What is open beside the task's step, for the compass. */
export type CompassOpen = {
  questions?: number
  /** The start's one question: where the person answers from now on (`chat_questions`). */
  place?: true
  cards?: number
  steps?: string[]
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
  ): { move: Move; message?: string } | null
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
  otherWork(ctx: Ctx, task: Task): Promise<string[]>
  adoptPlan(ctx: Ctx, repo: RepoRef, requested: string | null): Promise<Result<boolean>>
  shippedPayload(ctx: Ctx, task: Task): Promise<NextPayload>

  // Verify: its rounds, its record and its exit.
  runVerify(ctx: Ctx, task: Task, control: string): Promise<Result<NextPayload>>
  checksFirst(ctx: Ctx, task: Task): Promise<NextPayload>
  finalPayload(ctx: Ctx, task: Task): Promise<NextPayload>
  verifyRecordErrors(ctx: Ctx, task: Task): Promise<ValidationError[]>
  pendingExit(ctx: Ctx, task: Task): Promise<VerifyExit | null>
  currentFacts(ctx: Ctx, task: Task): Promise<KeepFacts | null>
  keepHolds(ctx: Ctx, task: Task, exit: VerifyExit): Promise<boolean>
  exitPick(exit: VerifyExit, answer: ExitAnswer): ExitPick
  pickOf(exit: VerifyExit, answer: ExitAnswer | undefined): ExitPick | undefined
  explicitKeep(exit: VerifyExit, answer: ExitAnswer | undefined): boolean
  exitQuestion(exit: VerifyExit): Record<string, unknown>
  exitQuestionNow(ctx: Ctx, task: Task, exit: VerifyExit): Promise<Record<string, unknown>>
  answerMove(label: string | undefined): string
}
