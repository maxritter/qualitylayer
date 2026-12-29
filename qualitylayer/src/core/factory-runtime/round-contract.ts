// A round: a background factory a trigger started. Its agent has no network and no sign-ins; what leaves
// the computer goes through QualityLayer, within the limits the person allowed when they switched the
// trigger on. The types its parts share, and those limits as the factory's file says them.

import type { AgentUsage, AutomationPolicy, FactoryAutomationDef } from "../../factory-contracts.ts"

/** What a round does by itself; it reports every other move instead. */
export type RoundLimits = {
  /** As the factory names them; none: the checkout's own. */
  repositories: readonly string[]
  own: { push: boolean; reply: boolean; merge: boolean }
  others: { review: boolean; approve: boolean }
  commands: NonNullable<AutomationPolicy["commands"]>
  read: NonNullable<AutomationPolicy["read"]>
}

/** One round's folder: the agent writes in `agent` only, and reads `answers`. */
export type RoundFolders = { agent: string; requests: string; answers: string; tmp: string }

/** What the agent asks for; untrusted, whoever wrote it. */
export type RoundRequest = {
  verb: "show" | "checkout" | "push" | "reply" | "review" | "merge" | "run"
  /** Omitted where the round covers one repository. */
  repository?: string
  number?: number
  /** The commit message, the reply or the review. */
  text?: string
  /** A comment's place in the change, or the thread a reply belongs to. */
  file?: string
  line?: number
  thread?: string
  /** For `run`: the command's name and its words. */
  name?: string
  args?: readonly string[]
}
export type RoundReply = { ok: boolean; text: string }

export type RoundAnswer =
  | { ok: true; text: string; usage: AgentUsage }
  | { ok: false; reason: string; usage: AgentUsage | null }

export function roundLimits(automation: FactoryAutomationDef): RoundLimits {
  const { ownPrs = {}, teammatePrs = {} } = automation.prPolicy ?? {}
  return {
    repositories: automation.repositories ?? [],
    own: {
      push: ownPrs.push === "auto",
      reply: ownPrs.reply === "auto",
      merge: ownPrs.merge === "when-approved",
    },
    others: { review: teammatePrs.review === "auto", approve: teammatePrs.approve === "auto" },
    commands: automation.commands ?? {},
    read: automation.read ?? [],
  }
}

/** What bounds the moves a person allows, beside what each move has to meet. */
export const boundsOf = (moves: number): readonly string[] => [
  `At most ${moves} of these in one run, all its stages together`,
  "Once a stage has checked out someone else’s pull request, it no longer pushes, replies, merges or runs your commands",
]

/** Said beside the commands a round runs: the yes covers what they are, never the code they work on. */
export const CHECKED_OUT_CODE =
  "A command that builds or tests also runs the code checked out at that moment, whoever wrote it."
