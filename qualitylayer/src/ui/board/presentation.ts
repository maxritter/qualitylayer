import { agentName, blocked, cardMachine, dependency } from "../../core/board/search.ts"

export {
  agentName,
  blocked,
  cardMachine,
  crossMachineWaiting,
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
import type { Route } from "../hooks-route.ts"

export const CONTEXT_NAMES = {
  feedback: "Feedback",
  note: "Note",
  link: "Link",
  plan: "Saved plan",
  artifact: "Artifact",
  research: "Research",
  story: "Product story",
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

/** The moves that leave the planner's place taken: the next start still waits for it. */
const PLANNER_HELD: readonly string[] = ["Answer a question", STOPPED_LABEL, REVIEW_STAGE]

export function planning(board: BoardState, except?: string, targetMachine?: string) {
  return board.cards.some((card) => {
    if (card.id === except) return false
    if (targetMachine !== undefined && (cardMachine(card) ?? "local") !== targetMachine)
      return false
    if (card.stage !== "plan") return false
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
  dependsOn?: string,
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

function dependencyWait(board: BoardState, dependsOn: string | undefined, target: StartTarget) {
  if (blocked(board, dependsOn)) return `Planning waits for ${dependsOn} to ship.`
  const parent = dependsOn ? dependency(board, dependsOn) : undefined
  if (parent?.state !== "shipped") return ""
  const elsewhere = (cardMachine(parent) ?? "local") !== (target.machine || "local")
  const landed = parent.landed === true || parent.remote?.landed === true
  if (!elsewhere || landed) return ""
  return `Planning waits for ${dependsOn} to merge before starting on ${target.machineName ?? "this machine"}.`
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

/**
 * Where a card's task opens: its waiting move (Start the build → Implement, Review the change →
 * Verify, Answer a question → the Plan's questions), on the machine that runs it.
 */
export type TaskTarget = { route: Route } | { hash: string }
export function taskTarget(card: BoardCard): TaskTarget | undefined {
  const task = card.task
  if (!task) return undefined
  const move = card.state === "needs-you" ? card.status : undefined
  const doc =
    move === "Start the build" ? "implement" : move === "Review the change" ? "verify" : null
  if (card.remote) {
    const suffix = doc ? `/${doc}` : ""
    return {
      hash: `#/machine/${encodeURIComponent(card.remote.machine)}/task/${encodeURIComponent(card.remote.task)}${suffix}`,
    }
  }
  return {
    route: {
      view: "task",
      id: task,
      doc,
      ...(move === "Answer a question" ? { focus: "plan" } : {}),
    },
  }
}

/**
 * A card waiting for the person or running with agents opens its task straight away, as Home's
 * rows do. Unavailable workflows, failed starts and an offline machine keep the card's dialog.
 */
export function directTarget(card: BoardCard, machineOffline: boolean): TaskTarget | undefined {
  if (card.state !== "needs-you" && card.state !== "active") return undefined
  if (card.status === "Workflow unavailable") return undefined
  if (card.remote && machineOffline) return undefined
  return taskTarget(card)
}

export function openTarget(target: TaskTarget, go: (route: Route) => void) {
  if ("hash" in target) window.location.hash = target.hash
  else go(target.route)
}
