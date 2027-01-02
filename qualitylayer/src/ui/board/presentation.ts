import {
  agentName,
  blocked,
  cardMachine,
  counts,
  dependency,
  waitingFor,
} from "../../core/board/search.ts"

export {
  agentName,
  cardMachine,
  matchingCards as visibleCards,
} from "../../core/board/search.ts"

import { agentGap, gapSentence } from "./agent-words.ts"

export { agentTrouble, type BoardMachine, cardReach } from "./machine-reach.ts"

import {
  type BoardCard,
  type BoardContext,
  type BoardState,
  REVIEW_STAGE,
} from "../../core/board/types.ts"
import { STOPPED_LABEL } from "../../core/run/contracts.ts"

export const CONTEXT_NAMES = {
  feedback: "Feedback",
  note: "Note",
  link: "Link",
  plan: "Saved plan",
  artifact: "Artifact",
} satisfies Record<BoardContext["kind"], string>

export function stepIndex(card: BoardCard) {
  if (card.state === "shipped") return 3
  return Math.max(0, ["plan", "implement", "verify"].indexOf(card.stage ?? ""))
}

const CARD_STATUS: Partial<Record<BoardCard["state"], (card: BoardCard) => string>> = {
  archived: (card) => (card.task ? "Archived task" : "Archived idea"),
  "needs-you": (card) => card.status ?? "Needs you",
  active: (card) =>
    card.status ?? ["Planning", "Building", "Verifying"][stepIndex(card)] ?? "With agents",
  scheduled: () => "Up next",
  shipped: (card) => (card.shipped ? `Shipped · ${card.shipped}` : "Shipped"),
  failed: () => "Could not start",
}

export function cardStatus(card: BoardCard): string {
  if (card.status === "Workflow unavailable") return card.status
  return CARD_STATUS[card.state]?.(card) ?? ""
}

/** What the button on a card that waits for the person says, and first what went wrong, if something did. */
export function waitingMove(card: BoardCard): { trouble?: string; move: string } {
  const { state, status } = card
  if (state === "failed") return { trouble: cardStatus(card), move: "See why" }
  if (status === "Workflow unavailable") return { trouble: status, move: "See options" }
  if (status === STOPPED_LABEL) return { trouble: status, move: "Continue" }
  return { move: status ?? "Open" }
}

/** The card an idea or a queued start waits for: until it ships, or until its change is merged elsewhere. */
export function cardWait(board: BoardState, card: BoardCard) {
  const id = waitingFor(board).get(card.id)
  if (id === undefined) return undefined
  return { id, words: `Waiting for ${id}${blocked(board, card.dependsOn) ? "" : " to merge"}` }
}

/** The moves that leave the planner's place taken: the next start still waits for it. */
const PLANNER_HELD: readonly string[] = ["Answer a question", STOPPED_LABEL, REVIEW_STAGE]

export function planning(board: BoardState, except?: string, targetMachine?: string) {
  return board.cards.some((card) => {
    if (card.id === except) return false
    if (targetMachine !== undefined && (cardMachine(card) ?? "local") !== targetMachine)
      return false
    if (card.stage !== "plan" || !counts(card)) return false
    return card.state === "active" || PLANNER_HELD.includes(card.status ?? "")
  })
}

type StartTarget = {
  machine?: string
  machineName?: string
  targetAgents?: string[]
  connected?: boolean
}

export function startTiming(
  board: BoardState,
  agent: string,
  dependsOn: readonly string[] = [],
  except?: string,
  opts: StartTarget = {},
) {
  const waits = dependencyWait(board, dependsOn, opts)
  if (waits) return waits
  if (board.paused) return "Planning starts are paused. This idea waits until you resume."
  const available = opts.targetAgents ?? board.agents
  return (
    reachWait(board, agent, available, opts) ||
    (slotTaken(board, except, opts.machine || "local", available) ? slotWait(agent, opts) : "")
  )
}

function dependencyWait(board: BoardState, dependsOn: readonly string[], target: StartTarget) {
  const open = dependsOn.filter((id) => blocked(board, [id]))
  if (open.length) return `Planning waits for ${open.join(" and ")} to ship.`
  const unmerged = dependsOn.filter((id) => {
    const parent = dependency(board, id)
    const here = (parent && cardMachine(parent)) ?? "local"
    const landed = parent?.landed === true || parent?.remote?.landed === true
    return here !== (target.machine || "local") && !landed
  })
  if (!unmerged.length) return ""
  return `Planning waits for ${unmerged.join(" and ")} to merge before starting on ${target.machineName ?? "this machine"}.`
}

function reachWait(
  board: BoardState,
  agent: string,
  available: string[] | undefined,
  target: StartTarget,
) {
  const on = target.machine && (target.machineName ?? target.machine)
  if (target.machine && target.connected === false)
    return `${on} is offline. This idea will start when it reconnects.`
  if (!available || available.includes(agent)) return ""
  return target.machine
    ? `${agentName(agent)} is unavailable on ${on}.`
    : `${gapSentence(agent, agentGap(board, agent) ?? "not-installed")}. This idea waits until that changes, or choose another agent.`
}

/** A plan runs on the machine, or an idea queued there can start before this one. */
function slotTaken(
  board: BoardState,
  except: string | undefined,
  machine: string,
  available: string[] | undefined,
) {
  const queuedHere = (card: BoardCard) =>
    card.id !== except &&
    card.state === "scheduled" &&
    (cardMachine(card) ?? "local") === machine &&
    !blocked(board, card.dependsOn)
  return (
    planning(board, except, machine) ||
    board.cards.some((card) => queuedHere(card) && (!available || available.includes(card.agent)))
  )
}

function slotWait(agent: string, { machine, machineName }: StartTarget) {
  return machine
    ? `${agentName(agent)} will start on ${machineName ?? machine} when its planning slot is available.`
    : `${agentName(agent)} will start when the planning slot is available.`
}
