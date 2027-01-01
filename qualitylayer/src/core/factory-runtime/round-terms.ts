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
import { readLocalAutomationRecord } from "./local-state.ts"
import type { FrozenCopy } from "./local-state-shape.ts"
import { MOVES_A_ROUND, RUNS_A_ROUND } from "./round-actions.ts"
import { roundCommands } from "./round-commands.ts"
import { boundsOf, frozenNote, frozenWords, roundLimits, runsWords } from "./round-contract.ts"
import { isRoundAgent } from "./round-parts.ts"
import { collectStages } from "./stage-map.ts"
import { triggerRows } from "./trigger-rows.ts"

export type RoundTerms = {
  /** Each schedule and event, with who may start it. */
  when: readonly string[]
  /** As the factory names them; none: the repository it is in. */
  repositories: readonly string[]
  /** What it does on the person's own pull requests, and on other people's; none: it changes nothing there. */
  own: readonly string[]
  others: readonly string[]
  /** How many of those moves one round makes at most. */
  moves: number
  /** Every command line it runs with the person's sign-ins. */
  commands: readonly string[]
  /** How often its agent may have a named one run; 0: it names none. */
  runs: number
  /** The state they run at, once the trigger is on. */
  frozen?: Pick<FrozenCopy, "at" | "edited" | "head">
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
  const { repositories, own, others, commands: named, read } = roundLimits(automation)
  const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id)
  const { timezone = "UTC" } = spec
  const rows = triggerRows(automation, { timezone, now: 0, enabled: false })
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
    when: rows.map(({ words, who }) => (who ? `${words}. ${who}` : words)),
    repositories,
    own: [
      ...(own.push ? ["push fixes"] : []),
      ...(own.reply ? ["reply"] : []),
      ...(own.merge ? ["merge once someone else approved and every check is green"] : []),
    ],
    others: [...(others.review ? ["review"] : []), ...(others.approve ? ["approve"] : [])],
    moves: MOVES_A_ROUND,
    commands: [...new Set(commands)],
    runs: Object.keys(named).length > 0 ? RUNS_A_ROUND : 0,
    ...(local?.enabledLocally && local.frozen ? { frozen: local.frozen } : {}),
    read,
    ...staff(spec, bindings),
  }
}

const dateOf = (at: number): string => new Date(at).toLocaleString("en-GB")

/** The terms as lines for a terminal or a chat. */
export function termsLines(terms: RoundTerms): string[] {
  const { when, repositories, own, others, moves, commands, runs, frozen, read, agents } = terms
  return [
    ...when.map((line) => `When: ${line}`),
    `Where: ${repositories.join(", ") || "this repository"}`,
    ...(own.length > 0 ? [`Your pull requests: ${own.join(", ")}`] : []),
    ...(others.length > 0 ? [`Other people's pull requests: ${others.join(", ")}`] : []),
    ...(own.length + others.length === 0 ? ["Pull requests: changes none"] : boundsOf(moves)),
    ...(commands.length > 0
      ? [
          "Commands it runs with your sign-ins:",
          ...commands.map((line) => `  ${line}`),
          ...(runs > 0 ? [runsWords(runs)] : []),
          frozenNote(frozen ? frozenWords(frozen, dateOf(frozen.at)) : null),
        ]
      : []),
    ...(read.length > 0 ? [`Folders it reads in your home: ${read.join(", ")}`] : []),
    `Agent: ${agents.map((agent) => AGENT_NAMES[agent]).join(", ") || "none"}`,
  ]
}
