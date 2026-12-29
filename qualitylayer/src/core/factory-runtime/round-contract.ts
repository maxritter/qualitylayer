// A round: a background factory a trigger started. Its agent has no network and no sign-ins; what leaves
// the computer goes through QualityLayer, within the limits the person allowed when they switched the
// trigger on. The types its parts share, and those limits as the factory's file says them.

import type { AgentUsage, AutomationPolicy, FactoryAutomationDef } from "../../factory-contracts.ts"
import type { FrozenCopy } from "./local-state-shape.ts"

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

/** What two tries of one stage used. */
export const together = (a: AgentUsage | null, b: AgentUsage | null): AgentUsage | null =>
  a && b
    ? {
        fresh: a.fresh + b.fresh,
        cached: a.cached + b.cached,
        output: a.output + b.output,
        ms: a.ms + b.ms,
      }
    : (a ?? b)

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

/** Why a trigger stops, or a round ends, once the factory is no longer what the person said yes to. */
export const CONSENT_CHANGED =
  "The factory changed since you switched this trigger on. It waits until you have seen it again and switch it on."

/** Which state of the repository a copy holds; `date` is the day in the reader's words. */
export const frozenWords = ({ head, edited }: Pick<FrozenCopy, "edited" | "head">, date: string) =>
  `${date}${head ? `, commit ${head.slice(0, 7)}` : ""}${edited ? " with your uncommitted changes" : ""}`

/** How often its agent may have a named command run. */
export const runsWords = (runs: number): string =>
  `Its agent may start your named commands ${runs} times in one run at most.`

/** Said beside the commands a round runs. `since` is the state they stand at; none before the yes. */
export const frozenNote = (since: string | null): string =>
  since === null
    ? "They run as they stand when you switch this on. Later pulls, branches and edits change nothing in them; switch it on again to use newer ones. Files Git ignores, such as .env and installed packages, are copied from your checkout as each run starts."
    : `They run as they stood on ${since}. Switch it on again to use newer ones.`
