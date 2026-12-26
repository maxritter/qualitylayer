// The dry run of an automation's triggers.

import type { FactoryAutomationDef, FactorySpec } from "../../factory-contracts.ts"
import { ownValue } from "../own-value.ts"

type Simulation = {
  matched: boolean
  targetStage: string | null
  path: readonly string[]
  wouldDispatch: boolean
  summary: string
}

const noMatch = (summary: string): Simulation => ({
  matched: false,
  targetStage: null,
  path: [],
  wouldDispatch: false,
  summary,
})

/** The field of a sample event when it names one; null matches any trigger. */
const named = (value: unknown): string | null => (typeof value === "string" ? value : null)

const targetStageOf = (spec: FactorySpec, { target }: FactoryAutomationDef): string | null =>
  target.kind === "stage"
    ? target.stage
    : (spec.blueprint.start[0]?.stage ?? spec.blueprint.stageOrder[0] ?? null)

/** Deterministic forward path preview from `targetStage`. */
function forwardPath(spec: FactorySpec, targetStage: string | null): string[] {
  const path: string[] = []
  const seen = new Set<string>()
  let cursor = targetStage
  while (cursor && !seen.has(cursor) && path.length < 12) {
    seen.add(cursor)
    path.push(cursor)
    const stage = spec.blueprint.stages[cursor]
    const nextEdge = stage?.to.find((e) => !seen.has(e.stage))
    cursor = nextEdge?.stage ?? null
  }
  return path
}

/**
 * 0-token dry-run trigger simulator (`POST /api/factories/automations/test`).
 * Matches `sampleEvent` against the automation's declared triggers without dispatching or spawning.
 */
export function simulateAutomationTrigger(
  spec: FactorySpec,
  automationId: string,
  sampleEvent?: Readonly<Record<string, unknown>>,
): Simulation {
  const auto = ownValue(spec.automations, automationId)
  if (!auto) return noMatch(`Automation "${automationId}" not found in factory "${spec.id}".`)
  const provider = named(sampleEvent?.provider)
  const event = named(sampleEvent?.event)
  const matchedTrigger = auto.triggers.find(
    (t) => (!provider || t.provider === provider) && (!event || t.event === event),
  )
  if (!matchedTrigger)
    return noMatch(
      `Sample event (${provider ?? "any"}/${event ?? "any"}) did not match any trigger on "${automationId}".`,
    )

  const targetStage = targetStageOf(spec, auto)
  const path = forwardPath(spec, targetStage)
  return {
    matched: true,
    targetStage,
    path,
    wouldDispatch: targetStage !== null,
    summary: `Matched ${matchedTrigger.provider}/${matchedTrigger.event} -> ${targetStage ?? "worker"} (${path.join(" -> ") || "single step"}).`,
  }
}
