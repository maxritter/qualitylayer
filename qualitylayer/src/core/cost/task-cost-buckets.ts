import type { Ctx } from "../../ctx.ts"
import type { NativeAgent } from "../agents/ids.ts"
import { type FlowStepId, flowStepOf } from "../flow.ts"
import { readEvents, type Task } from "../task/store.ts"
import { type CostHelper, type CostLine, kindOfId, kindOfText } from "./labels.ts"
import type { LedgerCall, TaskCostTotal } from "./ledger.ts"
import {
  addTokens,
  allTokens,
  type PricingContext,
  pricedCost,
  priceOf,
  type Tokens,
  zeroTokens,
} from "./prices.ts"
import { type Brief, type Call, mergeNativeCredits } from "./transcripts.ts"

export type Bucket = {
  byModel: Record<string, Tokens>
  usd: number
  unpriced: Record<string, number>
  nativeCredits?: Call["nativeCredits"]
  reportedCreditValueUsd?: number
  estimateUsd?: number
}

export type StepBucket = { all: Bucket; session: Bucket; times: number[] }

export type HelperRow = Bucket & {
  missing?: true
  kind?: CostHelper["kind"]
  agent?: NativeAgent
  /** Every call it made: all of its cost is counted in the step it began in. */
  calls: Call[]
  first: number | null
  last: number | null
  brief: Brief
  prompt: string | null
  description: string | null
  fallback: string
}

export const bucket = (): Bucket => ({ byModel: {}, usd: 0, unpriced: {} })

/** A call's pricing at the time it ran, for the rates that change on a date. */
const pricingAt = (call: Call): PricingContext => ({
  ...call.pricing,
  ...(typeof call.at === "number" ? { at: call.at } : {}),
})

export function put(into: Bucket, call: Call): void {
  const tokens = into.byModel[call.model] ?? zeroTokens()
  addTokens(tokens, call.tokens)
  into.byModel[call.model] = tokens
  into.nativeCredits = mergeNativeCredits(into.nativeCredits, call.nativeCredits)
  if (call.reportedCreditValueUsd !== undefined) {
    into.usd += call.reportedCreditValueUsd
    into.reportedCreditValueUsd = (into.reportedCreditValueUsd ?? 0) + call.reportedCreditValueUsd
    return
  }
  const priced = pricedCost({ [call.model]: call.tokens }, pricingAt(call))
  if (
    priced.unpriced.length === 0 &&
    allTokens(call.tokens) > 0 &&
    call.pricing?.grokAggregate?.source !== "native"
  )
    into.estimateUsd = (into.estimateUsd ?? 0) + priced.usd
  into.usd += priced.usd
  for (const row of priced.unpriced)
    into.unpriced[row.model] = (into.unpriced[row.model] ?? 0) + row.tokens
}

/** What months archived long ago cost this task, as the start of its total: figures keep their order and sums. */
export function seedArchived(total: Bucket, archived: TaskCostTotal): void {
  total.usd = archived.usd
  total.nativeCredits = archived.nativeCredits
  total.reportedCreditValueUsd = archived.reportedCreditValueUsd
  total.estimateUsd = archived.estimateUsd
  total.byModel.archived = {
    input: archived.tokens.input,
    output: archived.tokens.output,
    cacheRead: archived.tokens.cacheRead,
    cacheWrite5m: archived.tokens.cacheWrite - archived.tokens.cacheWrite1h,
    cacheWrite1h: archived.tokens.cacheWrite1h,
  }
  for (const row of archived.unpriced) total.unpriced[row.model] = row.tokens
}

export function lineOf(b: Bucket): CostLine {
  const tokens = zeroTokens()
  for (const t of Object.values(b.byModel)) addTokens(tokens, t)
  return {
    tokens,
    all: allTokens(tokens),
    usd: b.nativeCredits?.status === "unavailable" && b.estimateUsd === undefined ? null : b.usd,
    ...(b.nativeCredits ? { nativeCredits: b.nativeCredits } : {}),
    ...(b.reportedCreditValueUsd !== undefined
      ? { reportedCreditValueUsd: b.reportedCreditValueUsd }
      : {}),
    ...(b.estimateUsd !== undefined ? { estimateUsd: b.estimateUsd } : {}),
    unpriced: Object.entries(b.unpriced).map(([model, tokens]) => ({ model, tokens })),
  }
}

/** The model that carried most of a bucket's tokens. */
export function mainModel(b: Bucket): string {
  let best = "unknown"
  let most = -1
  for (const [model, tokens] of Object.entries(b.byModel)) {
    const n = allTokens(tokens)
    if (n > most) {
      best = model
      most = n
    }
  }
  return best
}

/** Which step a moment belongs to, from the task's own stage changes. */
export async function stepClock(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "stage">,
): Promise<(at: number | null) => FlowStepId> {
  const changes = (await readEvents(ctx, task))
    .filter((e) => typeof e.ts === "number" && typeof e.to === "string")
    .map((e) => ({ at: e.ts as number, step: flowStepOf(e.to as string) }))
    .sort((a, b) => a.at - b.at)
  const now = flowStepOf(task.stage) ?? "verify"
  return (at) => {
    if (at === null) return now
    let step: FlowStepId = "plan"
    for (const change of changes) {
      if (change.at > at) break
      if (change.step !== null) step = change.step
    }
    return step
  }
}

/** A wait longer than this between two calls is the person's time, not the agents'. */
const IDLE_MS = 5 * 60_000

/** Time the agents worked: the gaps between calls, side-by-side helpers counted once, idle waits left out. */
export function activeMs(times: number[]): number {
  const sorted = [...times].sort((a, b) => a - b)
  let total = 0
  for (let i = 1; i < sorted.length; i++) {
    const gap = (sorted[i] ?? 0) - (sorted[i - 1] ?? 0)
    if (gap <= IDLE_MS) total += gap
  }
  return total
}

function roleForHelper(helper: HelperRow | null): LedgerCall["role"] {
  if (helper === null) return "session"
  const byText = kindOfText(helper.prompt)
  if (byText === "cross-review") return "review"
  return kindOfId(helper.fallback) ?? byText
}

export function buildPendingLedgerCall(input: {
  task: Task
  agent: NativeAgent
  session: string
  call: Call
  helper: HelperRow | null
  sequence: number
}): LedgerCall {
  const { task, agent, session, call, helper, sequence } = input
  if (helper && call.at !== null) {
    helper.first = helper.first === null ? call.at : Math.min(helper.first, call.at)
    helper.last = helper.last === null ? call.at : Math.max(helper.last, call.at)
  }
  return {
    call: call.accountingId
      ? `${agent}:accounting:${call.accountingId}`
      : `${agent}:${session}:${call.id ?? sequence}`,
    ...(call.legacyIds
      ? { legacyCalls: call.legacyIds.map((id) => `${agent}:${session}:${id}`) }
      : {}),
    at: call.at,
    task: task.runtimeDir,
    taskId: `${task.repoId ?? ""}~${task.slug}`,
    title: task.title ?? task.slug,
    session,
    agent,
    role: roleForHelper(helper),
    label: helper?.description ?? null,
    model: call.model,
    ...call.tokens,
    cacheWrite: call.tokens.cacheWrite5m + call.tokens.cacheWrite1h,
    usd: call.reportedCreditValueUsd ?? priceOf(call.model, call.tokens, pricingAt(call)),
    ...(call.nativeCredits ? { nativeCredits: call.nativeCredits } : {}),
    ...(call.reportedCreditValueUsd !== undefined
      ? { reportedCreditValueUsd: call.reportedCreditValueUsd }
      : {}),
    ...(call.pricing !== undefined ? { pricing: call.pricing } : {}),
    helper:
      helper === null
        ? null
        : {
            brief: helper.brief,
            description: helper.description,
            fallback: helper.fallback,
            first: helper.first,
            last: helper.last,
            missing: helper.missing,
          },
  }
}
