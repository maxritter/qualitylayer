// The moves open in each state of a task: one table that `next`, `status` and every refusal read, so
// the three can never disagree (plan §3.7). It reads no files and imports only small pure helpers.

import { ownValue } from "../own-value.ts"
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
 * Where the Plan's gate stands: none yet, open, its reviewers at work, their review in and waiting
 * for the agent's answers, answered by the person with changes, or approved.
 */
export type PlanGate =
  | "none"
  | "open"
  | "reviewing"
  | "reviewed"
  | "changes"
  | "approved"
  | "earlier-approval"

export type MoveState =
  | { stage: "none" }
  | { stage: "chat" }
  | { stage: "plan"; gate: PlanGate }
  | {
      stage: "implement"
      started: boolean
      unticked: number
      unproven: number
      /** The Plan has no Done means step: nothing is unproven because nothing can be proven. */
      noStep?: true
    }
  | {
      stage: "verify"
      mode: VerifyMode
      waiting?: "question" | "permission"
      noStep?: true
      /** No fresh reviewer is due: the steps no green check proves on this code, or that the code moved. */
      unjudged?: readonly string[] | "moved"
      /** The Done means points the reviewer left for the person, not confirmed yet. */
      confirm?: readonly number[]
    }
  | { stage: "shipped"; done?: boolean }
  | { stage: "abandoned" }

const START: Move = {
  command: 'qualitylayer task start "<request>"',
  does: "start a task at Plan",
  by: "agent",
}
const brief = (step: string): Move => ({
  command: `qualitylayer brief ${step}`,
  does: "the step's text, once per session",
  by: "agent",
})
const wait = (_what: string, does: string, by: Move["by"] = "person"): Move => ({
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

const STATIC_STAGE_MOVES: Record<"none" | "chat" | "shipped" | "abandoned", Move[]> = {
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
  shipped: [{ command: "qualitylayer ship", does: "finish the approved handoff", by: "agent" }],
  abandoned: [{ ...START, does: "start a new task" }],
}

/** The moves legal now. Every state holds a move the agent can take alone, or a wait on the person. */
export function movesOf(state: MoveState): Move[] {
  if (state.stage === "plan") return planMoves(state.gate)
  if (state.stage === "implement") return implementMoves(state)
  if (state.stage === "verify")
    return state.waiting
      ? [wait(state.waiting, "end your turn and check again after the person responds")]
      : [...unprovenMoves(state.unjudged), ...verifyMoves(state.mode)]
  if (state.stage === "shipped" && state.done === true) return []
  return STATIC_STAGE_MOVES[state.stage]
}

const PLAN_NONE_MOVES: Move[] = [
  brief("plan"),
  {
    command: "qualitylayer plan draft",
    does: "validate the Plan; start the enabled review or reuse its existing run",
    by: "agent",
  },
  {
    command: "qualitylayer gate open plan",
    does: "ask the person to approve the Plan",
    by: "agent",
  },
]

const PLAN_GATE_MOVES: Record<PlanGate, Move[]> = {
  reviewing: [
    wait(
      "review",
      "end your turn cleanly; QualityLayer wakes you when the Plan's reviewers finish",
      "agent",
    ),
    brief("plan"),
  ],
  reviewed: [
    {
      command: "qualitylayer gate open plan",
      does: "unlock Approve once each finding in reviews/plan.md is answered",
      by: "agent",
    },
    {
      command: "qualitylayer plan draft",
      does: "validate the Plan; start the enabled review or reuse its existing run",
      by: "agent",
    },
  ],
  open: [
    wait(
      "approval",
      "end your turn cleanly while the person reads; QualityLayer wakes you when they approve or comment",
    ),
    APPROVED_HERE,
    {
      command: "qualitylayer plan draft",
      does: "validate the Plan; start the enabled review or reuse its existing run",
      by: "agent",
    },
    {
      command: "qualitylayer gate open plan",
      does: "reopen the gate after folding a comment in; under Verify only or Autonomous, auto-approve once nothing blocks it",
      by: "agent",
    },
  ],
  changes: [
    {
      command: "qualitylayer comments take",
      does: "read the person's comments, then apply and resolve them",
      by: "agent",
    },
    {
      command: "qualitylayer gate open plan",
      does: "ask again once they are applied",
      by: "agent",
    },
  ],
  approved: [
    {
      command: "qualitylayer build start",
      does: "take the approved Plan's build here",
      by: "agent",
    },
  ],
  "earlier-approval": PLAN_NONE_MOVES,
  none: PLAN_NONE_MOVES,
}

function planMoves(gate: PlanGate): Move[] {
  return PLAN_GATE_MOVES[gate]
}

function implementMoves(state: Extract<MoveState, { stage: "implement" }>): Move[] {
  if (!state.started)
    return [
      {
        command: "qualitylayer build start",
        does: "take the build here and get its text",
        by: "agent",
      },
    ]
  const moves: Move[] = [
    {
      command: 'qualitylayer progress "<line>" --for T<n>',
      does: "say what is being built",
      by: "agent",
    },
    { command: "qualitylayer check task T<n>", does: "record a card's focused check", by: "agent" },
  ]
  if (state.unproven > 0) moves.push(PROVE_STEP)
  if (state.unticked === 0 && state.unproven === 0)
    moves.unshift({
      command: "qualitylayer build done",
      does: "the build is ready: start Verify",
      by: "agent",
    })
  else
    moves.push({
      command: 'qualitylayer build done --defer "<why>"',
      does: "start Verify with cards or steps still open",
      by: "agent",
    })
  return [...moves, brief("implement")]
}

const PROVE_STEP: Move = {
  command: "qualitylayer check step A<n> -- <program> <args…>",
  does: "run the command that proves a Done means step on the built tree and record it",
  by: "agent",
}

const PROVE_ALL: Move = {
  command: "qualitylayer check steps",
  does: "prove every card and Done means step whose pass is missing or older than the code, in one call",
  by: "agent",
}

/** The steps no check proves on this code, where no fresh reviewer is due, come before every other move. */
const unprovenMoves = (unjudged: readonly string[] | "moved" | undefined): Move[] =>
  unjudged !== undefined && unjudged !== "moved" && unjudged.length > 0 ? [PROVE_ALL] : []

function verifyMoves(mode: VerifyMode): Move[] {
  switch (mode) {
    case "checking":
      return [
        brief("verify"),
        {
          command: "qualitylayer verify --json",
          does: "0-token deterministic checks, security scans, and Qlty",
          by: "agent",
        },
        {
          command: "qualitylayer verify judge",
          does: "hand out the fresh reviewer, or read its verdict once it has finished",
          by: "agent",
        },
      ]
    case "fixing":
      return [
        {
          command: "qualitylayer verify fix",
          does: "fix actionable failures within the approved scope",
          by: "agent",
        },
        {
          command: "qualitylayer verify recheck",
          does: "a fresh reviewer rechecks what failed and what the change affected",
          by: "agent",
        },
      ]
    case "asked":
      return [
        {
          command: "qualitylayer next",
          does: "check the person's answer to the exit question; end your turn cleanly until answered",
          by: "agent",
        },
        {
          command: "qualitylayer verify fix",
          does: "one more fix round, on their answer",
          by: "agent",
        },
        {
          command: "qualitylayer verify keep-red",
          does: "keep red checks and review it, on their answer",
          by: "agent",
        },
      ]
    case "yours":
      return [
        wait(
          "approval",
          "end your turn cleanly; QualityLayer wakes you when the person approves or comments",
        ),
        APPROVED_HERE,
        { command: "qualitylayer verify recheck", does: "recheck after a fix", by: "agent" },
      ]
    case "rechecking":
      return [
        {
          command: "qualitylayer verify recheck",
          does: "recheck the fix for their comment",
          by: "agent",
        },
        wait(
          "approval",
          "end your turn cleanly while waiting; their approval still saves during recheck",
        ),
        APPROVED_HERE,
      ]
  }
}

/** Who a state waits for, when it waits for someone other than the agent; null when the agent moves. */
export function waitingFor(state: MoveState): string | null {
  if (state.stage === "plan")
    return state.gate === "open"
      ? "the person's approval of the Plan"
      : state.gate === "reviewing"
        ? "the Plan's reviewers"
        : null
  if (state.stage === "verify" && state.waiting)
    return state.waiting === "question" ? "the person's answer" : "the person's permission"
  if (state.stage === "verify")
    return state.mode === "asked"
      ? "the person's answer to the exit question"
      : state.mode === "yours"
        ? "the person's review and approval"
        : null
  return null
}

/** The step a state's brief is for, or null where no step text applies. */
export function briefStepOf(state: MoveState): "plan" | "implement" | "verify" | null {
  return state.stage === "plan" || state.stage === "implement" || state.stage === "verify"
    ? state.stage
    : null
}

const DONE_VERB_BY_STAGE: Partial<Record<MoveState["stage"], string>> = {
  plan: "qualitylayer plan draft, then qualitylayer gate open plan",
  implement: "qualitylayer build done",
  verify: "qualitylayer verify judge",
}

const STATIC_MEANT_VERBS: Record<string, string> = {
  judge: "qualitylayer verify judge",
  rerun: "qualitylayer verify recheck",
  round: "qualitylayer verify fix",
  keep: "qualitylayer verify keep-red",
  abandon: "qualitylayer task abandon",
  implement: "qualitylayer build start",
  accept: "qualitylayer next",
  "outline-early": "qualitylayer build start, once the Plan is approved",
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
  if (word === "done") return DONE_VERB_BY_STAGE[state.stage] ?? null
  return ownValue(STATIC_MEANT_VERBS, word) ?? null
}
