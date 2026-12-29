// What a round works with: the agent in its closed sandbox (round-agent.ts), and the commands that act for
// it within the person's limits (round-actions.ts, round-mailbox.ts). A test puts its own in their place.

import { roundActions } from "./round-actions.ts"
import { runRoundAgent } from "./round-agent.ts"
import { roundAgentHolds } from "./round-agent-probe.ts"
import type { RoundFolders, RoundLimits, RoundReply } from "./round-contract.ts"
import { openMailbox, roundHelp } from "./round-mailbox.ts"

export { isRoundAgent, type RoundAgent } from "./round-agent-command.ts"

export type RoundParts = {
  holds: typeof roundAgentHolds
  agent: typeof runRoundAgent
  actions: typeof roundActions
  mailbox(
    folders: RoundFolders,
    act: (request: unknown) => Promise<RoundReply>,
  ): Promise<{ close(): Promise<void> }>
  help(folders: RoundFolders, limits: RoundLimits): string
}

export const roundParts: RoundParts = {
  holds: roundAgentHolds,
  agent: runRoundAgent,
  actions: roundActions,
  mailbox: openMailbox,
  help: roundHelp,
}
