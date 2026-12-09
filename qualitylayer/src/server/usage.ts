// `GET /api/usage?period=7|30|month`: what the agents' own transcripts say was used, by agent, model
// and day, with the period before it, the sessions, the estimated cost by kind and speed, and how each
// agent is billed (core/cost/usage.ts). It reads when asked and never on a timer. While files in the
// range are still unread the answer says `complete: false` with how many are left, and asking again
// reads more.

import {
  type BillingHints,
  USAGE_PERIODS,
  type Usage,
  UsageIndex,
  type UsagePeriod,
} from "../core/cost/usage.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"

/** Held for the life of the server, so a second request reads only what changed since the first. */
let index: UsageIndex | null = null
const getIndex = () => (index ??= new UsageIndex())
let generation = 0
let latest: { home: string; data: Usage; generation: number } | null = null
export const usageGeneration = (): number => generation
export function markUsageDirty(): void {
  generation++
}
export function cachedUsage(ctx: Ctx): { data: Usage; dirty: boolean } | null {
  return latest?.home === ctx.home
    ? { data: latest.data, dirty: latest.generation !== generation }
    : null
}

/** The resource guard's drop: the next request reads the transcripts again. */
export function dropUsageIndex(): void {
  getIndex().drop()
  latest = null
}

const DEFAULT_PERIOD: UsagePeriod = 30

/** `period` from the query: 7, 30 or month; 30 when absent. */
export function usagePeriod(value: string | null): UsagePeriod | null {
  if (value === null || value === "") return DEFAULT_PERIOD
  return USAGE_PERIODS.find((period) => String(period) === value) ?? null
}

export async function readUsage(
  ctx: Ctx,
  period: string | null,
  hints: BillingHints = {},
): Promise<Result<Usage>> {
  const range = usagePeriod(period)
  if (range === null)
    return err({ code: "bad_args", message: `period must be one of ${USAGE_PERIODS.join(", ")}` })
  const started = generation
  const data = await getIndex().read(ctx, range, hints)
  latest = { home: ctx.home, data, generation: started }
  return ok(data)
}
