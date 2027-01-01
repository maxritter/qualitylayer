// Every way through a factory, with the approvals that stop it. Browser-safe.
import type {
  FactoryGateDef,
  FactorySpec,
  FactoryStageDef,
  ParamRef,
} from "../../factory-contracts.ts"
import { ownValue } from "../own-value.ts"

const defaultOf = (spec: FactorySpec, param: string) => ownValue(spec.parameters, param)?.default
export const settled = <T>(spec: FactorySpec, value: T | ParamRef | undefined): unknown =>
  typeof value === "object" && value !== null && "param" in value
    ? defaultOf(spec, value.param)
    : value

/** Whether the factory's own defaults leave this approval out. */
function skippedByDefault(spec: FactorySpec, { skipWhen }: FactoryGateDef): boolean {
  if (!skipWhen) return false
  const value = defaultOf(spec, skipWhen.param)
  return "is" in skipWhen ? value === skipWhen.is : skipWhen.in.some((each) => each === value)
}

const BACK = new Set<string | undefined>([
  "gate.changes-requested",
  "suite.failed",
  "reviews.blocking",
])
const MOST_WAYS = 2000

export const approvalsAt = (spec: FactorySpec, stage: FactoryStageDef): string[] =>
  spec.background || spec.kind === "automation"
    ? []
    : Object.values(stage.gates)
        .filter((gate) => gate.kind === "approve" && !skippedByDefault(spec, gate))
        .map((gate) => `${stage.id}/${gate.id}`)

/** The stages a run can go on to from here, without the ways that send the change back. */
function onwardFrom(spec: FactorySpec, stage: FactoryStageDef): string[] {
  const skipped = (gate: string | undefined) => {
    const named = gate === undefined ? undefined : ownValue(stage.gates, gate)
    return named !== undefined && skippedByDefault(spec, named)
  }
  const open = stage.to.filter(({ fact, gate }) => {
    if (BACK.has(fact)) return false
    if (fact === "gate.skipped") return skipped(gate)
    return fact !== "gate.approved" || !skipped(gate)
  })
  return [...new Set(open.map((edge) => edge.stage))].filter((id) => id !== stage.id)
}

/** Every way from the start to an end, each with the approvals that stop it. */
export function pathsWithApprovals(spec: FactorySpec): { path: string[]; approvals: string[] }[] {
  const { start, stages, stageOrder } = spec.blueprint
  const ways: { path: string[]; approvals: string[] }[] = []
  const go = (id: string, path: string[], approvals: string[]): void => {
    const stage = ownValue(stages, id)
    if (ways.length >= MOST_WAYS || path.includes(id)) return
    if (!stage) {
      ways.push({ path, approvals })
      return
    }
    const onward = onwardFrom(spec, stage)
    const takes = (through: string[], passed: string[]) => {
      if (onward.length === 0) ways.push({ path: through, approvals: passed })
      for (const next of onward) go(next, through, passed)
    }
    takes([...path, id], [...approvals, ...approvalsAt(spec, stage)])
    // A stage with a condition is left out of some runs, and what it holds with it.
    if (stage.when) takes(path, approvals)
  }
  const starts = start.length > 0 ? start.map((edge) => edge.stage) : stageOrder.slice(0, 1)
  for (const id of new Set(starts)) go(id, [], [])
  return ways
}
