// The ways a factory leaves to whoever ends a stage, each with the sentence that says when it is taken:
// which are open now, and what one names to take it (`done --to <stage> --why "<sentence>"`).

import type {
  FactoryEdgeDef,
  FactorySpec,
  FactoryStageDef,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import type { Way } from "../engine-client/contract.ts"
import { pathsWithApprovals } from "../factory/allowed-ways.ts"

export const TO_WAY = '--to <stage> --why "<one sentence>"'

export const choicesOf = (edges: readonly FactoryEdgeDef[]): FactoryEdgeDef[] =>
  edges.filter(({ choice }) => choice)

/** The ways into the first stage while a run waits for the one its request needs; empty once it is at work. */
export const startWays = (run: ResolvedFactoryRun): FactoryEdgeDef[] =>
  run.status === "starting" && run.attempts.length === 0
    ? choicesOf(run.pinnedSpec.blueprint.start)
    : []

/** The ways open now, at the start or at the end of the stage at work. */
export function waysNow(run: ResolvedFactoryRun): FactoryEdgeDef[] {
  const stage = run.pinnedSpec.blueprint.stages[run.executingStageId ?? ""]
  return stage ? choicesOf(stage.to) : startWays(run)
}

const nameOf = (spec: FactorySpec, id: string): string =>
  spec.blueprint.stages[id]?.displayName ?? (id === "end" ? "the end" : id)

/** The approvals each path from here on asks for, as the comparison of two factories counts them. */
const approvalsFrom = (spec: FactorySpec, way: FactoryEdgeDef): string[][] =>
  pathsWithApprovals({ ...spec, blueprint: { ...spec.blueprint, start: [way] } }).map(
    ({ approvals }) => approvals,
  )

/** The stages whose approval the way goes past while another of these ways asks for it. */
function passedBy(spec: FactorySpec, ways: readonly FactoryEdgeDef[], way: FactoryEdgeDef) {
  const own = approvalsFrom(spec, way)
  const past = ways
    .flatMap((each) => approvalsFrom(spec, each).flat())
    .filter((approval) => !own.every((path) => path.includes(approval)))
  return new Set(past.map((approval) => approval.split("/")[0] ?? ""))
}

/** The stages whose approval a choice can go past, each with the sentences that say when. */
export function passedWhen(spec: FactorySpec): Map<string, string[]> {
  const { start, stages } = spec.blueprint
  const passed = new Map<string, string[]>()
  for (const edges of [start, ...Object.values(stages).map(({ to }) => to)]) {
    const ways = choicesOf(edges)
    for (const way of ways)
      for (const id of passedBy(spec, ways, way))
        passed.set(id, [...(passed.get(id) ?? []), (way.when ?? "").replace(/\.$/, "")])
  }
  return passed
}

/** One line per way: the stage it names, when it is taken, and whose approval it goes past. */
export function wayLines(spec: FactorySpec, ways: readonly FactoryEdgeDef[]): string {
  return ways
    .map((way) => {
      const past = [...passedBy(spec, ways, way)].map((id) => nameOf(spec, id))
      const without = past.length > 0 ? ` (without the approval in ${past.join(" and ")})` : ""
      return `- \`${way.stage}\` (${nameOf(spec, way.stage)}): ${way.when ?? ""}${without}`
    })
    .join("\n")
}

/** Why this stage cannot be left with what was named, with the ways it has; null when it can. */
export function wayProblem(
  { pinnedSpec }: ResolvedFactoryRun,
  from: Pick<FactoryStageDef, "displayName" | "to"> | null,
  way: Way | undefined,
): string | null {
  const edges = from?.to ?? pinnedSpec.blueprint.start
  const ways = choicesOf(edges)
  const place = from?.displayName ?? "The start"
  if (ways.length === 0) {
    const single = edges.some(({ stage, fact }) => stage === way?.to && fact === "always")
    return way === undefined || single
      ? null
      : `${place} has no choice of ways: leave \`--to\` out and it goes on by itself.`
  }
  if (way !== undefined && way.why.trim() !== "" && ways.some(({ stage }) => stage === way.to))
    return null
  const lead =
    way === undefined
      ? `${place} has several ways on. Name the one that fits with \`${TO_WAY}\``
      : `\`${way.to}\` is no way from here. These are, each taken with \`${TO_WAY}\``
  return `${lead}:\n${wayLines(pinnedSpec, ways)}`
}
