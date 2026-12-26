import { join } from "node:path"
import { type Ctx, err, type Result } from "../../ctx.ts"
import type { CrossReviewPoint } from "../config.ts"
import { NAMES } from "../docs/names.ts"
import type { FormalRequestChanges } from "../items.ts"
import { ANNOTATION_RECORD_BYTES, jsonBytes } from "../records/contract.ts"
import { readOptionalRecordBytes, writeRecordText } from "../records/files.ts"
import type { ReviewHandle } from "../review/cross.ts"
import type { PlanReviewCoverage } from "../review/plan-input.ts"
import type { ApprovedChange } from "../ship/approved-change.ts"
import type { ShipChoice } from "../ship/choice.ts"
import type { SeenPage } from "../stop/decision.ts"
import type { PageStamp } from "../stop/page-stamp.ts"
import { currentTaskRecordOwner } from "../task/answer-migration.ts"
import { chatApproval } from "../task/prompts.ts"
import type { SessionProof } from "../task/session-proof.ts"
import type { Task } from "../task/store.ts"
import type { Comment } from "./comments.ts"

export const FINAL = "final"

/** The Plan gate's target is the Plan's file. */
export const PLAN_TARGET = NAMES.plan

/** The id prefix of an item only the person can confirm; the point follows it (`done:8`). */
export const CONFIRM_ITEM = "verify:confirm:"

/** What the prompt hook tells the agent when it recorded the person's typed approval; the skill names it. */
export const CHAT_APPROVAL = "QualityLayer recorded your approval of"

/** The final approval's ship choices, as the Review card's Approve menu names them. */
export const APPROVE_PULL_REQUEST = "Approve and open a pull request"
export const APPROVE_ONLY = "Approve only"

/** The Plan is approved: any later edit of it goes through `plan amend` so what changed is on record. */
export const PLAN_APPROVED_RULE = `The Plan is approved. Every edit to it from now on goes through \`qualitylayer plan amend --by agent --note "<what changed, and why>"\`, or, where it changes what the person agreed, through \`--by user\` with \`--asked "<their exact words>"\` added; leave that call's block exactly as it is.`

/** What the person is told when their typed approval came before the App showed the final gate. */
export const NOT_SHOWN_YET =
  "The review is not on your screen yet. Wait until the App shows Approve on the Verify page, then approve there or say approve again."

/** An approval that names a gate this task's final Review never had. */
export const NOT_THIS_REVIEW =
  "That approval was sent from a page that does not show this task's Review. Reload the Verify page and approve there."
export const PLAN_INVALID =
  "The Plan no longer validates. Fix it and reopen its gate before approving."
export const PLAN_CHANGED =
  "The Plan changed after approval. Reopen its gate to review the current Plan."

export const isDocument = (target: string) => target !== FINAL

export type GateDecisionOrigin = {
  kind: "question"
  id: string
  number: number
  receipt: string
  action: string
}

/** An approving review outside QualityLayer: where, who, and the commit it covers. */
export type OutsideApproval = {
  via: "github"
  url: string
  /** The review's own id there: it approves one round of the task. */
  id?: string
  login: string
  name?: string
  revision: string
}

export type GateFile = {
  id?: string
  revision?: string
  /** The evidence shown for this owned-code/approved-scope revision, independent of check results. */
  finalReview?: { schema: 1; code?: string; basis?: string }
  target: string
  opened: number
  decision: "pending" | "approved" | "changes"
  decided?: number
  /** Who decided: chat, cockpit, or policy (the stage is set not to stop). */
  by?: string
  /** The actual question/action receipt, when a question card or chat picker decided it. */
  origin?: GateDecisionOrigin
  /** Exact drafts sent with this decision, so replay cannot take a later edit. */
  commentIds?: string[]
  requestChanges?: FormalRequestChanges
  settled?: boolean
  /** When this gate decision was atomically committed as settled (epoch ms). */
  settledAt?: number
  /** The drawn page as the person had it when they decided; null when they decided without one. */
  page?: PageStamp | null
  /** Its task went back to the build after this approval, so the approval covers an earlier version. */
  reopened?: true
  /** True when the App settled an approved Plan gate before the planner's `wait` heard it. */
  settledByApp?: true
  /** The final review as read while the agents check the change again: the person is not told of it yet. */
  rechecking?: true
  /** Opened while this review ran: Approve stays locked until the agent opens the gate again. */
  waitsFor?: CrossReviewPoint
  /** Gate revision captured when a completed review actually matched the Plan documents. */
  reviewed?: { revision: string; run: number }
  planReviewCoverage?: PlanReviewCoverage
  /** The agent session that opened it (null for an agent that names none): only a message typed in it approves by chat. */
  session?: string | null
  /** Recorded by the agent at the person's request (`--asked`): the words they typed. */
  asked?: string
  /** When the App first served this final gate open, so that Approve was on a page; chat approvals count after it. */
  shown?: number
  /**
   * Every id this task's final Review had before a refresh gave it a new one, oldest first: an
   * approval from a page that still shows one of them is an approval of this Review. All are kept
   * (one short id per opening): a page the person has open can show any of them.
   */
  earlier?: string[]
  /**
   * The commit the checkout was on when this Review opened, and the same for each earlier id where
   * it is known: what each page showed. A pull request is opened only from the commit shown.
   */
  head?: string
  earlierHeads?: Record<string, string>
  /**
   * Where an approval that opens the pull request sends which branch, as the choice names it: the opening
   * is refused once it is another place or branch (core/ship/push-target.ts).
   */
  pushTo?: { id: string; to: string[]; branch?: string | null }
  /** Where a push went as each earlier id's question named it, where known. */
  earlierPlaces?: Record<string, string>
  /** When each earlier id's opening opened, where known: what a picker shown for it is judged against. */
  earlierOpened?: Record<string, number>
  /** Approved outside: the reviewer, the pull request and the commit it covered. */
  outside?: OutsideApproval
  /** The earlier id the approving page showed, when it was not this gate's own: the Review the person had on screen. */
  approvedOn?: string
  /** The commit the Review on the approving page showed, where known; `approvedHead` is what the approval covers. */
  shownHead?: string
  /**
   * The step the task was in when the person approved, when it had left Review for a recheck: the
   * approval stands on the Review they saw and closes the task from that step.
   */
  approvedDuring?: string
  /** The commit the checkout was on when the person approved the final Review (`approvedCommit`). */
  approvedHead?: string
  /** What that approval covers beside its commit: the task's files no commit held at that moment. */
  approvedChange?: ApprovedChange
  /**
   * How the person chose to ship with an approval saved during a recheck (`approvedDuring`): part
   * of their approval, kept here for the record; applying the approval makes it the ship record.
   */
  ship?: ShipChoice
  /**
   * Where the build goes, as the person picked it with this Plan approval in the App (Approve ▾);
   * none: Settings' handover. Read by sessions inside and outside the App alike.
   */
  handover?: "continue" | "fresh" | "manual"
}

export type GateOutcome =
  | {
      decision: "pending"
      again: true
      /** While a helper runs: the one line for the user, and that the gate is still open. */
      status?: string
      gate?: "open"
      then_do?: string
    }
  | {
      decision: "approved"
      next: string
      /** The answers and comments the person sent along with the approval, each with its item and kind. */
      notes?: Comment[]
      /** What to do with them; present with `notes`. */
      then_do?: string
      /** The Plan's approval in a task: how the approved Plan is changed from now on. */
      afterApproval?: string
    }
  | {
      decision: "changes"
      comments: Comment[]
      requestChanges?: FormalRequestChanges
      then_do: string
    }
  | { decision: "review-ready"; file: string; then_do: string }
  /** A planning gate is still open, and the person commented: answer, then wait again. */
  | { decision: "comments"; comments: Comment[]; then_do: string }
  | { decision: "timeout"; resume: string }

/** One question of a gate's chat review: asked after `question show` with its `gate` and `item`. */
export type ChatQuestion = {
  /** The question's id in a `question ask --batch`: each entry passes through as it is. */
  id: string
  gate: string
  /** The open review the answer is recorded on. */
  gateId: string
  /** The Done means points it confirms; none for a decision or the approval. */
  points: number[]
  /** The decision it is about; none for the approval question that ends the review. */
  item?: string
  question: string
  lead?: string
  /** `words`: the choice asks what should change, so the App's card moves to the field (Change…). */
  choices: { label: string; detail?: string; words?: true }[]
}

export type OpenResult = {
  gateId: string
  /** A command that blocks until the wait is over; none where the session ends its turn and is woken. */
  wait?: string
  target: string
  opened: number
  message: string
  /** The page the person reads here, while something is left to do on it. */
  page?: import("../stop/reply.ts").PageField["page"]
  then_do: string
  /** The other agent's review of this document, started with the gate. */
  reviews?: ReviewHandle[]
  /** The questions the agent asks the person in its picker to decide the gate in the chat. */
  chat_review: ChatQuestion[]
  /** Ready native picker calls for `chat_review` when approvals happen in the agent's chat. */
  chat_questions?: import("../task/chat-questions.ts").ChatQuestions
  /** Ready input for the next confirmation batch; approval follows only after confirmations settle. */
  question_batch?: { id: string; title: string; questions: ChatQuestion[]; small?: string }
  approval_question?: ChatQuestion
  confirmations_remaining?: number
  your_turn?: string
  /** True when `verify-only` or `autonomous` gate mode auto-approved the Plan into Implement. */
  autoApproved?: true
  gateMode?: import("../flow.ts").GateMode
}

export type Recorded = {
  target: string
  decision: string
  /** How many answers and comments went to the agent with this decision. */
  sent?: number
  /** The App's approval was recorded as changes: an unsent answer asks for one. */
  turned?: true
}

export type RecordOptions = {
  remark?: string
  by?: string
  /** The decision carries the answers the person left unsent, as an approval from the App does. */
  carryAnswers?: boolean
  gateId?: string
  /** The final owned-code/scope revision displayed by the App. */
  revision?: string
  /** The drawn page on the person's screen; absent for a decision made without one (chat, a command). */
  page?: SeenPage
  origin?: GateDecisionOrigin
  /** The agent recorded it at the person's request: their words, as their last prompt holds them. */
  asked?: string
  /** The final approval's ship choice, for an approval saved during a recheck: it is kept with it. */
  ship?: ShipChoice
  /** The change was approved outside (a reviewed pull request) by this named approver, for this commit. */
  outside?: OutsideApproval
  /** Explicit human override: bypasses running/unfolded background review locks so the person is never stuck. */
  force?: boolean
  /** The Plan approval's pick of where the build goes (Approve ▾), saved with the decision. */
  handover?: GateFile["handover"]
}

/** Where a decision came from, as the gate keeps it: a question's receipt, their words, who approved outside. */
export const sourceOf = ({
  origin,
  asked,
  outside,
}: RecordOptions): Pick<GateFile, "origin" | "asked" | "outside"> => ({
  ...(origin !== undefined ? { origin } : {}),
  ...(asked !== undefined ? { asked } : {}),
  ...(outside !== undefined ? { outside } : {}),
})

/** What the final approval and the agent's next move both read, from one place. */
export type ReviewStanding = {
  /** The counted pass covers the code, the Plan and the deviations as they are, and no agreed fix is waiting for a fresh look. */
  passStands: boolean
  /** Nothing moved and nothing is left open: the person may approve. */
  settled: boolean
  /**
   * Review goes back to Verify: the pass no longer stands, or something an agent can settle is
   * open. False while only the person can settle what is open (a question, a need).
   */
  recheck: boolean
  /** What is open now. */
  open: import("../open-items.ts").OpenItem[]
  /** What moved and what is open, in words, for the refusal and the reply. */
  why: string
  /** The pass does not stand because the task's code moved since the judge ruled (not the Plan alone). */
  codeMoved: boolean
}

/** What the person picked in the agent's question tool, as the agent's hook read it from the tool's response. */
export type PickedAnswer = {
  session: string
  /** The text of the question the person answered. */
  question: string
  /** The label they chose, or the words they typed instead of one. */
  answer: string
  /** What they wrote beside the choice, when the picker takes notes. */
  notes?: string
  proof?: SessionProof
}

/** The commit a final approval covers: the one its review on GitHub names, else the one it was given on. */
export const approvedCommit = (gate: GateFile): string | undefined =>
  gate.outside?.revision ?? gate.approvedHead

export const gateKey = (gate: GateFile): string => gate.id ?? String(gate.opened)

/** The Review ids a gate answers to: its own and every earlier one. */
export const answersTo = (gate: GateFile, id: string): boolean =>
  id === gateKey(gate) || (gate.earlier ?? []).includes(id)

/**
 * Whether a review question is this gate's own. It names the gate's id, or none. The approval
 * question of the final Review (it names no item) is also this Review's when it names an earlier
 * id of it: it was put to the person on an earlier opening of the same Review, and their Approve
 * on it counts as the header button's does. An item question stays with the opening it was asked on.
 */
export const questionIsOf = (
  gate: Pick<GateFile, "id" | "opened" | "target" | "earlier">,
  question: { gateId?: string; item?: string },
): boolean =>
  question.gateId === undefined ||
  question.gateId === (gate.id ?? String(gate.opened)) ||
  (gate.target === FINAL &&
    question.item === undefined &&
    (gate.earlier ?? []).includes(question.gateId))

/** The gate target (the Plan's file, or "final") a gate may be opened on at the task's stage. */
export function expectedTarget(task: Task): string | null {
  if (task.stage === "verify") return FINAL
  if (task.stage === "plan") return PLAN_TARGET
  return null
}

/** The command that opens a gate: its target is a word (`plan`, `final`), not the Plan's file name. */
export const gateOpenCommand = (target: string): string =>
  `qualitylayer gate open ${target === PLAN_TARGET ? "plan" : target}`

export const ONE_GATE = `This flow has one gate: \`${gateOpenCommand(PLAN_TARGET)}\``

/** Two words are the same when only their case and the space around them differ. */
export const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** `approve`, `approved` or `/ql approve` alone on the first line, whatever its case and trailing punctuation. */
export function isApproval(prompt: string): boolean {
  return chatApproval(prompt)
}

/** The review this decision answered was replaced by a newer one. */
export function replaced(target: string): Result<never> {
  return err({
    code: "validation_failed",
    message: "This review was replaced by a newer one; decide on the current review.",
    errors: [
      {
        line: 1,
        rule: "review-replaced",
        message: "The decision refers to a review that is no longer open",
        fix_hint: gateOpenCommand(target),
        severity: "error",
      },
    ],
  })
}

function gatePath(task: Pick<Task, "runtimeDir">): string {
  return join(task.runtimeDir, "gate.json")
}

/**
 * An approval on GitHub an earlier version saved without its review: nothing says what it covers. It
 * never closes the task, and the final review opens again (`approvalOver`).
 */
export const unnamed = (gate: GateFile): boolean =>
  gate.by === "outside" && gate.outside === undefined

/** The gate as it stands. An approval that says nothing of what it covers has nothing to apply. */
export async function readGate(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<GateFile | null> {
  const gate = await storedGate(ctx, task)
  return gate !== null && unnamed(gate) ? { ...gate, settled: true } : gate
}

async function storedGate(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<GateFile | null> {
  const owner = await currentTaskRecordOwner(ctx, task)
  if (owner) {
    const bytes = await readOptionalRecordBytes(ctx, owner, "gate.json", ANNOTATION_RECORD_BYTES)
    return bytes
      ? (JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(bytes)) as GateFile)
      : null
  }
  const path = gatePath(task)
  if (!(await ctx.fs.exists(path))) return null
  try {
    return JSON.parse(await ctx.fs.readFile(path)) as GateFile
  } catch {
    return null
  }
}

export async function writeGate(ctx: Ctx, task: Task, gate: GateFile): Promise<void> {
  const owner = await currentTaskRecordOwner(ctx, task)
  if (owner) return writeRecordText(ctx, owner, "gate.json", jsonBytes(gate))
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(gatePath(task), `${JSON.stringify(gate, null, 2)}\n`)
}

/** Whether an approved gate's task stage has already converged to or past its target stage. */
export function gateStageConverged(
  task: Pick<Task, "stage">,
  gate: Pick<GateFile, "target" | "decision">,
): boolean {
  if (gate.decision !== "approved") return false
  if (gate.target === PLAN_TARGET)
    return task.stage === "implement" || task.stage === "verify" || task.stage === "shipped"
  if (gate.target === FINAL) return task.stage === "shipped"
  return false
}

/** The currently open, undecided gate, if any. */
export async function openGate(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<GateFile | null> {
  const gate = await readGate(ctx, task)
  if (gate === null || gate.settled === true || gate.decision !== "pending") return null
  return gate
}
