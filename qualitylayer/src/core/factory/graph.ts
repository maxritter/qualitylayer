import type { FactorySpec } from "../../factory-contracts.ts"

type Blueprint = FactorySpec["blueprint"]

export function stageOrderFrom(start: Blueprint["start"], stages: Blueprint["stages"]): string[] {
  const seen = new Set<string>()
  function visit(id: string) {
    if (seen.has(id) || !Object.hasOwn(stages, id)) return
    seen.add(id)
    for (const edge of stages[id]?.to ?? []) visit(edge.stage)
  }
  for (const edge of start) visit(edge.stage)
  for (const id of Object.keys(stages)) visit(id)
  return [...seen]
}

function automaticTargets(stages: Blueprint["stages"], id: string) {
  const stage = stages[id]
  if (!stage || !Object.hasOwn(stages, id)) return []
  if ((stage.loop.maxRounds ?? 0) >= 1 || stage.guardrails?.maxAttempts) return []
  return stage.to.filter((edge) => edge.fact !== "gate.changes-requested")
}

export function automaticCycle({ start, stages }: Blueprint): string | null {
  const active = new Set<string>()
  const visited = new Set<string>()
  function visit(id: string): string | null {
    if (visited.has(id)) return null
    visited.add(id)
    active.add(id)
    for (const edge of automaticTargets(stages, id)) {
      const problem = active.has(edge.stage)
        ? `Automatic cycle from "${id}" to "${edge.stage}" must declare a finite loop.maxRounds >= 1.`
        : visit(edge.stage)
      if (problem) return problem
    }
    active.delete(id)
    return null
  }
  for (const id of stageOrderFrom(start, stages)) {
    const problem = visit(id)
    if (problem) return problem
  }
  return null
}
