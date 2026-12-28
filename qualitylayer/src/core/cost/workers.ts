// Which agents and models built and reviewed a change, in one line for the result page. Read from the
// calls the cost view already keeps, so it covers every agent whose records name their model. What they
// do not say is left out.

import type { Ctx } from "../../ctx.ts"
import { AGENT_NAMES, type NativeAgent } from "../agents/ids.ts"
import type { FlowStepId } from "../flow.ts"
import type { Task } from "../task/store.ts"
import { taskCost } from "./index.ts"
import { modelLabel } from "./labels.ts"
import { type LedgerCall, readTaskLedger } from "./ledger.ts"
import { stepClock } from "./task-cost-buckets.ts"

const REVIEWS: ReadonlySet<LedgerCall["role"]> = new Set([
  "review",
  "cross-review",
  "judge",
  "security",
])

type StepAt = (at: number | null) => FlowStepId

/** Research and the Plan's own review are neither. */
function partOf(row: LedgerCall, stepAt: StepAt): "Built" | "Reviewed" | null {
  const step = stepAt(row.helper?.first ?? row.at)
  if (step === "plan") return null
  if (REVIEWS.has(row.role)) return "Reviewed"
  return step === "implement" || row.role === "fix" ? "Built" : null
}

/** `Claude Code (Opus 5.6, Sonnet 5.6) and Codex (GPT-6.1 Sol)`, whoever did most first. */
function whoOf(rows: readonly LedgerCall[]): string {
  const output = new Map<NativeAgent, Map<string, number>>()
  for (const { agent, model, output: tokens } of rows) {
    const models = output.get(agent) ?? new Map<string, number>()
    const label = modelLabel(model)
    models.set(label, (models.get(label) ?? 0) + tokens)
    output.set(agent, models)
  }
  const total = (models: Map<string, number>) => [...models.values()].reduce((a, b) => a + b, 0)
  return [...output]
    .sort(([, a], [, b]) => total(b) - total(a))
    .map(([agent, models]) => {
      const named = [...models].sort(([, a], [, b]) => b - a).map(([label]) => label)
      return `${AGENT_NAMES[agent]} (${named.join(", ")})`
    })
    .join(" and ")
}

/** `Built by … Reviewed by …`; empty where no record names a model. */
export function workersWords(rows: readonly LedgerCall[], stepAt: StepAt): string {
  const known = rows.filter(({ model }) => model !== "" && model !== "unknown")
  return (["Built", "Reviewed"] as const)
    .map((part) => ({ part, own: known.filter((row) => partOf(row, stepAt) === part) }))
    .filter(({ own }) => own.length > 0)
    .map(({ part, own }) => `${part} by ${whoOf(own)}.`)
    .join(" ")
}

/** In Verify's replies, where the agent draws the result page. */
export async function workersField(ctx: Ctx, task: Task): Promise<{ agents_and_models?: string }> {
  try {
    await taskCost(ctx, task)
    const { rows } = await readTaskLedger(ctx, task.runtimeDir)
    const words = workersWords(rows, await stepClock(ctx, task))
    return words === "" ? {} : { agents_and_models: words }
  } catch {
    // The reply never waits for a record that cannot be read.
    return {}
  }
}
