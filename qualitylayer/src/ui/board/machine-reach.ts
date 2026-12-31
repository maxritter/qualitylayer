// Whether the machine and agent a Board card runs on are reachable (presentation.ts re-exports it).

import { agentName, cardMachine } from "../../core/board/search.ts"
import type { BoardCard, BoardState } from "../../core/board/types.ts"
import { agentGap, agentSetupNeed, gapWords } from "./agent-words.ts"

/** A paired machine as the Board knows it; `agents` is unknown until its targets are read. */
export type BoardMachine = { id: string; name: string; connected?: boolean; agents?: string[] }

/**
 * Where a card runs, whether that is reachable and whether its agent can run there. Until the machine list loads (`machines`
 * undefined) nothing reads offline; once it has, a machine it lacks (removed) is offline.
 */
export function cardReach(card: BoardCard, board: BoardState, machines?: BoardMachine[]) {
  const id = cardMachine(card)
  const machine = id ? machines?.find((m) => m.id === id) : undefined
  const machineLabel = id ? (machine?.name ?? id) : undefined
  const machineOffline = Boolean(id && machines && (!machine || machine.connected === false))
  const agentMissing = id
    ? !machineOffline && !!machine?.agents && !machine.agents.includes(card.agent)
    : !!board.agents && !board.agents.includes(card.agent)
  return { machineLabel, machineOffline, agentMissing: agentMissing && missingWords(card, board) }
}

/** This computer says why; another one only that the agent cannot run there. */
function missingWords(card: BoardCard, board: BoardState) {
  const gap = cardMachine(card) ? undefined : agentGap(board, card.agent)
  return gap ? gapWords(gap) : "Unavailable"
}

type AgentNotice = {
  text: string
  title: string
  /** An agent of this computer, which Setup can fix. */
  setUp?: string
  /** A machine is out of reach, so connecting again may help. */
  machineOffline: boolean
}

const NEEDS_AGENT = new Set<BoardCard["state"]>(["scheduled", "active", "needs-you", "failed"])

/** The agent this card waits for and why it cannot run, or nothing when it can. */
function cardTrouble(card: BoardCard, board: BoardState, machines?: BoardMachine[]) {
  const { machineLabel, machineOffline, agentMissing } = cardReach(card, board, machines)
  if (!machineOffline && !agentMissing) return undefined
  const agent = agentName(card.agent)
  const why = `${agent} ${agentMissing ? agentMissing.toLowerCase() : "offline"}`
  return machineLabel
    ? { text: `${why} on ${machineLabel}`, machineOffline }
    : { text: why, machineOffline, setUp: agent }
}

/**
 * What the Board's header says when an agent a queued or running card needs cannot run:
 * "Codex offline on Studio Mac", "Claude Code not installed", or a count with every name in `title`.
 */
export function offlineNotice(
  owners: { board: BoardState }[],
  machines?: BoardMachine[],
): AgentNotice | undefined {
  const troubles = owners.flatMap(({ board }) =>
    board.cards
      .filter(({ state }) => NEEDS_AGENT.has(state))
      .flatMap((card) => cardTrouble(card, board, machines) ?? []),
  )
  const names = [...new Set(troubles.map(({ text }) => text))]
  const [first] = names
  if (first === undefined) return undefined
  const setUp = troubles.find((trouble) => trouble.setUp)?.setUp
  return {
    text: names.length === 1 ? first : `${names.length} agents unavailable`,
    title: names.join(", "),
    machineOffline: troubles.some((trouble) => trouble.machineOffline),
    ...(setUp ? { setUp } : {}),
  }
}

/** The Board's one line about its agents, and the move that fixes it. */
export function agentTrouble(owners: { board: BoardState }[], machines?: BoardMachine[]) {
  const need = owners[0] && agentSetupNeed(owners[0].board)
  if (need) return { ...need, title: undefined, inSetup: true }
  const notice = offlineNotice(owners, machines)
  if (!notice) return undefined
  const { text, title, setUp } = notice
  if (setUp) return { text, title, inSetup: true, action: `Set up ${setUp}` }
  const action = notice.machineOffline ? "Retry connection" : "Check again"
  return { text, title, inSetup: false, action }
}
