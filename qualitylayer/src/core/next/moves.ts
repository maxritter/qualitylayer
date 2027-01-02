// The moves open in each state of a task: one table that `next`, `status` and every refusal read, so
// the three can never disagree (plan §3.7). It reads no files and imports only small pure helpers.

import { ownValue } from "../own-value.ts"
import type { RequestStep } from "../ship/choice.ts"
import { parseStart } from "../task/intake.ts"
import { APPROVE_BY_WORDS, GO_AHEAD } from "../task/prompt-words.ts"
import type { VerifyMode } from "../task/stages.ts"

export type Move = {
  /** The command, as the agent types it. */
  command: string
  /** One line on what it does. */
  does: string
  /** Who takes it: the agent alone, or the person (the agent waits with `wait`). */
  by: "agent" | "person"
}

/**
 * Where the Plan's gate stands: none yet, open, open for an earlier version (`moved`), its reviewers
 * at work, their review in and waiting for the agent's answers, answered by the person with changes,
 * or approved.
 */
export type PlanGate =
  | "none"
  | "open"
  | "moved"
  | "reviewing"
  | "reviewed"
  | "changes"
  | "approved"
  | "earlier-approval"

export type MoveState =
  | { stage: "none" }
  | { stage: "chat" }
  | { stage: "plan"; gate: PlanGate }
  /**
   * `started`: a session builds it; `theirs`: another session than this one; `here`: this one will;
   * `left`: where its checklist stands, while something on it is not ticked. It says, it never holds.
   */
  | { stage: "implement"; started: boolean; theirs?: true; here?: true; left?: string }
  | { stage: "verify"; mode: VerifyMode; waiting?: "question"; theirs?: true }
  /** `request`: what the pull request they asked for needs; `done`: nothing is left to run. */
  | { stage: "shipped"; done?: boolean; request?: RequestStep }
  | { stage: "abandoned" }

const START: Move = {
  command: 'qualitylayer task start "<request>"',
  does: "start a task at Plan",
  by: "agent",
}
const DONE: Move = {
  command: "qualitylayer done",
  does: "as soon as it is built and tested, before anything that comes after it: runs the checks, says what is missing, then opens the person's review or starts the factory's next stage",
  by: "agent",
}
const TAKE: Move = {
  command: "qualitylayer task takeover",
  does: "the task's text again, for example after a shortened conversation; a session new to the task takes it on with this",
  by: "agent",
}
const wait = (does: string, by: Move["by"] = "person"): Move => ({
  command: "qualitylayer next",
  does,
  by,
})

/** The person's approval given in the agent's chat. */
const APPROVED_HERE: Move = {
  command: APPROVE_BY_WORDS,
  does: `when they approve in this chat. ${GO_AHEAD}`,
  by: "person",
}

const CREATE_REQUEST: Move = {
  command: "qualitylayer ship create",
  does: "open the pull request they picked in your dialog",
  by: "agent",
}

const FOLLOW_REQUEST: Move = {
  command: "qualitylayer ship",
  does: "follow the pull request they asked for",
  by: "agent",
}

const STATIC_STAGE_MOVES: Record<"none" | "chat" | "abandoned", Move[]> = {
  none: [START],
  chat: [
    {
      command: "qualitylayer chat promote --type feature|bugfix",
      does: "when the person asks, move this Chat to Plan; it keeps this task and conversation",
      by: "agent",
    },
    {
      command: "qualitylayer chat plan save --text <markdown>",
      does: "save the Chat's plan",
      by: "agent",
    },
  ],
  abandoned: [{ ...START, does: "start a new task" }],
}

/** The moves legal now. Every state holds a move the agent can take alone, or a wait on the person. */
export function movesOf(state: MoveState): Move[] {
  // Another session builds it: nobody takes that over unless the person says so. This session just
  // heard the approval: there is nothing to take.
  const led = ("theirs" in state && state.theirs) || ("here" in state && state.here)
  return led ? openMoves(state).filter((move) => move !== TAKE) : openMoves(state)
}

function shippedMoves({ done, request }: Extract<MoveState, { stage: "shipped" }>): Move[] {
  if (request === "create") return [CREATE_REQUEST]
  return done === true ? [] : [FOLLOW_REQUEST]
}

function openMoves(state: MoveState): Move[] {
  if (state.stage === "plan") return planMoves(state.gate)
  if (state.stage === "implement") return [DONE, TAKE]
  if (state.stage === "verify")
    return state.waiting
      ? [wait("end your turn and check again after the person responds")]
      : VERIFY_MOVES[state.mode]
  if (state.stage === "shipped") return shippedMoves(state)
  return STATIC_STAGE_MOVES[state.stage]
}

const ASK_APPROVAL: Move = {
  command: "qualitylayer gate open plan",
  does: "once the agreement is written: ask the person to approve it, or record it where this task needs no approval",
  by: "agent",
}

const PLAN_GATE_MOVES: Record<PlanGate, Move[]> = {
  none: [ASK_APPROVAL, TAKE],
  "earlier-approval": [ASK_APPROVAL, TAKE],
  reviewing: [
    wait("end your turn cleanly; QualityLayer wakes you when the Plan's reviewers finish", "agent"),
  ],
  reviewed: [
    { ...ASK_APPROVAL, does: "unlock Approve once each finding in reviews/plan.md is answered" },
  ],
  open: [
    wait(
      "end your turn cleanly while the person reads; QualityLayer wakes you when they approve or comment",
    ),
    APPROVED_HERE,
    { ...ASK_APPROVAL, does: "ask again after you changed the agreement" },
  ],
  moved: [{ ...ASK_APPROVAL, does: "ask again once the changed Plan is ready" }, TAKE],
  changes: [
    {
      command: "qualitylayer comments take",
      does: "read the person's comments, then apply and resolve them",
      by: "agent",
    },
    { ...ASK_APPROVAL, does: "ask again once they are applied" },
  ],
  approved: [DONE, TAKE],
}

const planMoves = (gate: PlanGate): Move[] => PLAN_GATE_MOVES[gate]

const VERIFY_MOVES: Record<VerifyMode, Move[]> = {
  checking: [DONE, TAKE],
  fixing: [DONE, TAKE],
  yours: [
    wait("end your turn cleanly; QualityLayer wakes you when the person approves or comments"),
    APPROVED_HERE,
    { ...DONE, does: "after a change to the code" },
  ],
  rechecking: [
    { ...DONE, does: "check the change made since the review opened; their approval still saves" },
    APPROVED_HERE,
  ],
}

/** Who a state waits for, when it waits for someone other than the agent; null when the agent moves. */
export function waitingFor(state: MoveState): string | null {
  if (state.stage === "plan")
    return state.gate === "open"
      ? "the person's approval of the Plan"
      : state.gate === "reviewing"
        ? "the Plan's reviewers"
        : null
  if (state.stage === "verify" && state.waiting) return "the person's answer"
  return state.stage === "verify" && state.mode === "yours"
    ? "the person's review and approval"
    : null
}

const MEANT_BY_DONE: Record<string, string> = {
  plan: ASK_APPROVAL.command,
  implement: DONE.command,
  verify: DONE.command,
}

const STATIC_MEANT_VERBS: Record<string, string> = {
  judge: DONE.command,
  rerun: DONE.command,
  round: DONE.command,
  keep: 'qualitylayer done --leave "<id>" --why "<why>"',
  abandon: "qualitylayer task abandon",
  implement: TAKE.command,
  accept: "qualitylayer next",
}

/**
 * The verb an old `next <word>` meant, read against the state: a word after `next` changes nothing,
 * the reply only names the command that does what it asked. Null for words that name no verb.
 */
export function meantVerb(words: string, state: MoveState): string | null {
  const said = words.trim()
  const start = parseStart(said)
  if (start !== null) {
    const suffix = { feature: "", chat: " --type chat", bugfix: " --type bug" }[start.type]
    return `qualitylayer task start ${JSON.stringify(start.problem)}${suffix}`
  }
  if (/^hand\s*back\b/i.test(said))
    return 'qualitylayer task handback "<reason>" --prompt "<prompt>"'
  if (/^show\s+me\b/i.test(said))
    return `qualitylayer show ${said.replace(/^show\s+me\b[:,]?\s*/i, "") || "<topic>"}`
  const word = said.toLowerCase().split(/\s+/)[0] ?? ""
  return (
    (word === "done" ? ownValue(MEANT_BY_DONE, state.stage) : ownValue(STATIC_MEANT_VERBS, word)) ??
    null
  )
}
