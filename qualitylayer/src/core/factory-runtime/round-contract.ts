// A round: a background factory a trigger started. Its agent has no network and no sign-ins; what leaves
// the computer goes through QualityLayer, within the limits the person allowed when they switched the
// trigger on. The types its parts share, and those limits as the factory's file says them.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  AgentUsage,
  AutomationPolicy,
  FactoryAutomationDef,
  FactorySpec,
} from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { sha256Text } from "./pin-record.ts"
import { collectStages } from "./stage-map.ts"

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
  verb: "show" | "checkout" | "push" | "reply" | "review" | "approve" | "merge" | "run"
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

/** Every command QualityLayer runs in a round with the person's sign-ins. */
export function roundCommands(spec: FactorySpec, automation: FactoryAutomationDef): string[] {
  const suites = Object.values(spec.suites).flatMap(({ steps }) =>
    steps.flatMap((step) => (step.kind === "custom" ? [step.run] : [])),
  )
  const work = [...collectStages(spec).values()].flatMap(({ stage }) => stage.work ?? [])
  return [...work, ...suites, ...Object.values(automation.commands ?? {})]
}

const SCRIPT = /\.(?:[cm]?[jt]s|sh|bash|zsh|py|rb|pl|php|ps1|cmd|bat)$/i

/** The text of a file a command would run; null for one it only reads, which changes as it is used. */
async function scriptText(ctx: Ctx, path: string): Promise<string | null> {
  const mode = (await ctx.fs.stat?.(path).catch(() => null))?.mode ?? 0
  return SCRIPT.test(path) || (mode & 0o111) !== 0 ? ctx.fs.readFile(path).catch(() => null) : null
}

/**
 * What the person's yes to a trigger is for: the factory's files, and for a round the scripts of the
 * repository its commands name too. A pull that changes one asks again.
 */
export async function consentDigest(
  ctx: Ctx,
  checkoutRoot: string,
  {
    spec,
    automation,
    treeDigest,
  }: {
    spec: FactorySpec
    automation: FactoryAutomationDef
    treeDigest: string
  },
): Promise<string> {
  if (!spec.background) return treeDigest
  const words = roundCommands(spec, automation).flatMap((line) => line.split(/[\s"'`;|&()=<>]+/))
  const scripts = [...new Set(words)].filter((word) => /^[\w.@-][\w./@-]*$/.test(word)).sort(byCode)
  const texts = await Promise.all(scripts.map((path) => scriptText(ctx, join(checkoutRoot, path))))
  const found = scripts.flatMap((path, at) => (texts[at] === null ? [] : [[path, texts[at]]]))
  return found.length === 0 ? treeDigest : sha256Text(JSON.stringify([treeDigest, found]))
}
