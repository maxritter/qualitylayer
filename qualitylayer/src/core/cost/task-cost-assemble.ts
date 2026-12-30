import type { Ctx } from "../../ctx.ts"
import { AGENT_NAMES } from "../agents/ids.ts"
import { readCheckRecords } from "../checks.ts"
import type { FlowStepId } from "../flow.ts"
import type { Task } from "../task/store.ts"
import {
  type CostStep,
  kindOfId,
  kindOfText,
  labelHelpers,
  modelLabel,
  projectChecks,
  type TaskCost,
} from "./labels.ts"
import { PRICE_NOTE } from "./prices.ts"
import {
  activeMs,
  type Bucket,
  bucket,
  type HelperRow,
  lineOf,
  mainModel,
  type StepBucket,
} from "./task-cost-buckets.ts"
import type { Brief } from "./transcripts.ts"

export function helperRowOf(
  helpers: Map<string, HelperRow>,
  sub: { prompt: string | null; brief: Brief },
  fallback: string,
  description: string | null,
): HelperRow {
  const id = sub.brief.helper ?? fallback
  const row: HelperRow = helpers.get(id) ?? {
    ...bucket(),
    calls: [],
    first: null,
    last: null,
    brief: sub.brief,
    prompt: sub.prompt,
    description,
    fallback: id,
  }
  helpers.set(id, row)
  return row
}

/** One row per step that ran, in the workflow's order. */
function stepRowsOf(
  steps: Map<FlowStepId, StepBucket>,
  incompleteSteps: ReadonlySet<FlowStepId>,
): CostStep[] {
  const order: FlowStepId[] = ["plan", "implement", "verify"]
  return order.flatMap((step) => {
    const s = steps.get(step)
    if (s === undefined) return []
    const session = lineOf(s.session)
    const model = mainModel(s.session)
    return [
      {
        step,
        ms: activeMs(s.times),
        session: session.all > 0 ? { ...session, model, modelLabel: modelLabel(model) } : null,
        ...lineOf(s.all),
        ...(incompleteSteps.has(step) ? { usd: null } : {}),
      },
    ]
  })
}

/** The helpers' rows, in the order they started; an own helper is named after its agent. */
function helperRowsOut(
  named: {
    id: string
    row: HelperRow
    kind: TaskCost["helpers"][number]["kind"]
    label: string
    first: number | null
  }[],
  stepAt: (at: number | null) => FlowStepId,
): TaskCost["helpers"] {
  return [...named]
    .sort((a, b) => (a.first ?? Number.MAX_SAFE_INTEGER) - (b.first ?? Number.MAX_SAFE_INTEGER))
    .map(({ id, row, kind, label }) => ({
      id,
      kind,
      label:
        kind === "own-helper"
          ? label.replace(
              /^(?:Claude Code's own helper|Agent's own helper)/,
              `${AGENT_NAMES[row.agent ?? "claude-code"]}'s own helper`,
            )
          : label,
      model: mainModel(row),
      modelLabel: modelLabel(mainModel(row)),
      ms: row.first !== null && row.last !== null ? row.last - row.first : 0,
      step: stepAt(row.first),
      calls: row.calls.length,
      ...lineOf(row),
      ...(row.missing ? { usd: null } : {}),
    }))
}

export async function assembleTaskCost(
  ctx: Ctx,
  task: Task,
  state: {
    steps: Map<FlowStepId, StepBucket>
    helpers: Map<string, HelperRow>
    total: Bucket
    missing: number
    incompleteSteps: ReadonlySet<FlowStepId>
    stepAt: (at: number | null) => FlowStepId
  },
): Promise<TaskCost> {
  const { steps, helpers, total, missing, incompleteSteps, stepAt } = state
  const stepList = stepRowsOf(steps, incompleteSteps)
  const named = labelHelpers(
    [...helpers.entries()].map(([id, row]) => ({
      id,
      row,
      kind: row.kind ?? kindOfId(id) ?? kindOfText(row.prompt),
      description: row.description,
      ...(row.agent !== undefined ? { reviewer: AGENT_NAMES[row.agent] } : {}),
      first: row.first,
    })),
  )
  const runs = projectChecks(await readCheckRecords(ctx, task))
  return {
    steps: stepList,
    // In the order they started.
    helpers: helperRowsOut(named, stepAt),
    checks: runs === null ? null : { step: stepAt(runs.firstAt), runs: runs.runs, ms: runs.ms },
    total: {
      ms: stepList.reduce((n, s) => n + s.ms, 0),
      ...lineOf(total),
      ...(missing ? { usd: null } : {}),
    },
    note:
      total.nativeCredits?.amount !== undefined
        ? "Copilot AI-credit usage value at $0.01 per credit; not additional money billed. Other calls use verified list estimates. Partial credit amounts are reported subtotals."
        : PRICE_NOTE,
    missing,
  }
}
