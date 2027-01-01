import type { FactorySpec } from "../../factory-contracts.ts"

type Blueprint = FactorySpec["blueprint"]

export function stageOrderFrom(start: Blueprint["start"], stages: Blueprint["stages"]): string[] {
  const seen = new Set<string>()
  function visit(id: string) {
    if (seen.has(id) || !Object.hasOwn(stages, id)) return
    seen.add(id)
    for (const edge of stages[id]?.to ?? []) visit(edge.stage)
  }
  // With a choice at the start, a stage that leads to another start stands before it.
  const reached = (from: string, seenHere = new Set<string>()): Set<string> => {
    for (const { stage } of (Object.hasOwn(stages, from) && stages[from]?.to) || [])
      if (!seenHere.has(stage)) reached(stage, seenHere.add(stage))
    return seenHere
  }
  const starts = start.map(({ stage }) => stage)
  const before = (a: string, b: string) => reached(a).has(b) && !reached(b).has(a)
  for (const id of starts.toSorted((a, b) => Number(before(b, a)) - Number(before(a, b)))) visit(id)
  for (const id of Object.keys(stages)) visit(id)
  return [...seen]
}

function automaticTargets(stages: Blueprint["stages"], id: string) {
  const stage = stages[id]
  if (!stage || !Object.hasOwn(stages, id)) return []
  if ((stage.loop.maxRounds ?? 0) >= 1 || stage.guardrails?.maxAttempts) return []
  return stage.to.filter((edge) => edge.fact !== "gate.changes-requested")
}

/**
 * An automatic way back without a limit, in a factory nobody watches. Where a person takes part the
 * agents go on until the work is right, unless the author sets `loop.maxRounds`.
 */
export function unwatchedCycle(
  spec: Pick<FactorySpec, "kind" | "background" | "blueprint">,
): string | null {
  if (spec.kind !== "automation" && !spec.background) return null
  const { start, stages } = spec.blueprint
  const active = new Set<string>()
  const visited = new Set<string>()
  const cycles: string[] = []
  function visit(id: string) {
    if (visited.has(id)) return
    visited.add(id)
    active.add(id)
    for (const { stage } of automaticTargets(stages, id))
      if (active.has(stage))
        cycles.push(
          `Automatic cycle from "${id}" to "${stage}" must declare a finite loop.maxRounds >= 1 in a background factory.`,
        )
      else visit(stage)
    active.delete(id)
  }
  for (const id of stageOrderFrom(start, stages)) visit(id)
  return cycles[0] ?? null
}
