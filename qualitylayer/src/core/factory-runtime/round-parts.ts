// What a round works with: the agent in its closed sandbox (round-agent.ts), and the commands that act for
// it within the person's limits (round-actions.ts, round-mailbox.ts). A test puts its own in their place.

import type { Ctx } from "../../ctx.ts"
import type { AutomationPolicy } from "../../factory-contracts.ts"
import type { NativeAgent } from "../agents/ids.ts"
import type { EffortChoice } from "../config-values.ts"
import { type RoundActions, roundActions } from "./round-actions.ts"
import type { RoundAnswer, RoundFolders, RoundLimits, RoundReply } from "./round-contract.ts"
import { openMailbox, roundHelp } from "./round-mailbox.ts"

const ROUND_AGENTS = ["claude-code", "codex", "antigravity"] as const
export type RoundAgent = (typeof ROUND_AGENTS)[number]
export const isRoundAgent = (agent: NativeAgent | null): agent is RoundAgent =>
  ROUND_AGENTS.some((each) => each === agent)

export type RoundParts = {
  holds(ctx: Ctx, agent: RoundAgent): Promise<{ ok: true } | { ok: false; why: string }>
  agent(
    ctx: Ctx,
    input: {
      agent: RoundAgent
      model: string
      effort: EffortChoice
      checkoutRoot: string
      folders: RoundFolders
      read: NonNullable<AutomationPolicy["read"]>
      prompt: string
      timeoutMs?: number
      signal: AbortSignal
    },
  ): Promise<RoundAnswer>
  actions(
    ctx: Ctx,
    input: { checkoutRoot: string; limits: RoundLimits; folders: RoundFolders },
  ): Promise<RoundActions>
  mailbox(
    folders: RoundFolders,
    act: (request: unknown) => Promise<RoundReply>,
  ): Promise<{ close(): Promise<void> }>
  help(folders: RoundFolders, limits: RoundLimits): string
}

// Slice C's module (round-agent.ts) takes the place of these two; until then no round starts.
export const roundParts: RoundParts = {
  holds: async () => ({ ok: false, why: "this version cannot hold it to a round's limits yet." }),
  agent: async () => ({ ok: false, reason: "This version starts no agent yet.", usage: null }),
  actions: roundActions,
  mailbox: openMailbox,
  help: roundHelp,
}
