// What a round does without asking, in the words the person reads before they switch its trigger on: the
// App's card and `factory triggers on` show the same.

import type { Ctx } from "../../ctx.ts"
import type {
  FactoryAutomationDef,
  FactoryRef,
  FactorySpec,
  LocalAutomationRuntimeState,
  LocalRoleBinding,
} from "../../factory-contracts.ts"
import { AGENT_NAMES, type NativeAgent } from "../agents/ids.ts"
import type { RawTreeFile } from "../factory/components/digest.ts"
import { resolveTeammateReadiness } from "../factory/roles.ts"
import { MOVES_A_ROUND } from "./round-actions.ts"
import { roundCommands } from "./round-consent.ts"
import { boundsOf, CHECKED_OUT_CODE, roundLimits } from "./round-contract.ts"
import { isRoundAgent } from "./round-parts.ts"
import { collectStages } from "./stage-map.ts"
import { humanCronSchedule } from "./utc-cron.ts"

export type RoundTerms = {
  when: string
  /** As the factory names them; none: the repository it is in. */
  repositories: readonly string[]
  /** What it does on the person's own pull requests, and on other people's; none: it changes nothing there. */
  own: readonly string[]
  others: readonly string[]
  /** How many of those moves one round makes at most. */
  moves: number
  /** Every command line it runs with the person's sign-ins. */
  commands: readonly string[]
  /** The folders of the home it reads. */
  read: readonly string[]
  agents: readonly NativeAgent[]
  /** Why it cannot be switched on here. */
  refusal?: string
}

/** A trigger's state here, for a background factory with what it does without asking. */
export type AutomationState = LocalAutomationRuntimeState & { round?: RoundTerms }

/** Who works in its stages here, or why nobody can. */
function staff(
  spec: FactorySpec,
  bindings: readonly LocalRoleBinding[],
): Pick<RoundTerms, "agents" | "refusal"> {
  const agents = new Set<NativeAgent>()
  for (const { stage } of collectStages(spec).values()) {
    if (stage.surface === "checks") continue
    const binding = bindings.find(({ workerId }) => workerId === stage.worker)
    const agent = binding?.resolvedAgent ?? null
    if (agent === null)
      return {
        agents: [...agents],
        refusal: `${stage.displayName}: ${binding?.reason ?? "no agent is set up for it."}`,
      }
    agents.add(agent)
    if (!isRoundAgent(agent))
      return {
        agents: [...agents],
        refusal: `${AGENT_NAMES[agent]} cannot be held to these limits. Choose Claude Code, Codex or Antigravity.`,
      }
  }
  return { agents: [...agents] }
}

export async function roundTerms(
  ctx: Ctx,
  {
    ref,
    checkoutRoot,
    spec,
    treeDigest,
    rawFiles,
  }: {
    ref: FactoryRef
    checkoutRoot: string
    spec: FactorySpec
    treeDigest: string
    rawFiles: Record<string, RawTreeFile>
  },
  automation: FactoryAutomationDef,
): Promise<RoundTerms> {
  const { repositories, own, others, read } = roundLimits(automation)
  const cron = automation.triggers.find(({ schedule }) => schedule)?.schedule?.cronUtc
  const { bindings } = await resolveTeammateReadiness(ctx, checkoutRoot, spec, rawFiles, {
    ref,
    definitionDigest: treeDigest,
    overlayRevision: "",
    parameters: {},
  })
  const commands = (await roundCommands(ctx, checkoutRoot, { spec, automation })).map(
    ({ run, cwd }) => (cwd === "." ? run : `${run} (in ${cwd})`),
  )
  return {
    when: cron ? humanCronSchedule(cron) : "When a pull request changes",
    repositories,
    own: [
      ...(own.push ? ["push fixes"] : []),
      ...(own.reply ? ["reply"] : []),
      ...(own.merge ? ["merge once someone else approved and every check is green"] : []),
    ],
    others: [...(others.review ? ["review"] : []), ...(others.approve ? ["approve"] : [])],
    moves: MOVES_A_ROUND,
    commands: [...new Set(commands)],
    read,
    ...staff(spec, bindings),
  }
}

/** The terms as lines for a terminal or a chat. */
export function termsLines(terms: RoundTerms): string[] {
  const { when, repositories, own, others, moves, commands, read, agents } = terms
  return [
    `When: ${when}`,
    `Where: ${repositories.join(", ") || "this repository"}`,
    ...(own.length > 0 ? [`Your pull requests: ${own.join(", ")}`] : []),
    ...(others.length > 0 ? [`Other people's pull requests: ${others.join(", ")}`] : []),
    ...(own.length + others.length === 0 ? ["Pull requests: changes none"] : boundsOf(moves)),
    ...(commands.length > 0
      ? [
          "Commands it runs with your sign-ins:",
          ...commands.map((line) => `  ${line}`),
          CHECKED_OUT_CODE,
        ]
      : []),
    ...(read.length > 0 ? [`Folders it reads in your home: ${read.join(", ")}`] : []),
    `Agent: ${agents.map((agent) => AGENT_NAMES[agent]).join(", ") || "none"}`,
  ]
}
