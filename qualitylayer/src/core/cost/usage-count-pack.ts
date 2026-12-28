import { billingCode } from "./accounting.ts"
import { isFastTier, priceOf } from "./prices.ts"
import type { Call } from "./transcripts.ts"
import type { Candidate } from "./usage-files.ts"
import type { Source } from "./usage-sources.ts"

/** One transcript's calls as flat numbers: see `STRIDE`. */
export type Indexed = {
  mtimeMs: number
  size: number
  models: string[]
  calls: number[]
  /** The numbers a call takes; an index made before the tier was kept has none and holds 9. */
  stride?: number
}

/** id, time, model, input, output, cache read, cache write 5m, cache write 1h, USD (-1: no price), fast tier (0 or 1). */
export const STRIDE = 13
/** A 53-bit number for an id, small enough to keep a million of them. */
const idNumber = (key: string): number => Number(BigInt(Bun.hash(key)) & 0x1fffffffffffffn)

function callKey(source: Source, file: Candidate, call: Call): string {
  if (call.accountingId) return `${source.agent}:accounting:${call.accountingId}`
  return source.sharedIds ? `${source.agent}:${call.id}` : `${file.path}:${call.id}`
}

function reportedUsdValue(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : -1
}

export function pack(source: Source, file: Candidate, calls: Call[]): Indexed {
  const models: string[] = []
  const flat: number[] = []
  for (const call of calls) {
    let model = models.indexOf(call.model)
    if (model === -1) model = models.push(call.model) - 1
    const usd = priceOf(call.model, call.tokens, { ...call.pricing, at: call.at ?? file.mtimeMs })
    flat.push(
      idNumber(callKey(source, file, call)),
      call.at ?? file.mtimeMs,
      model,
      call.tokens.input,
      call.tokens.output,
      call.tokens.cacheRead,
      call.tokens.cacheWrite5m,
      call.tokens.cacheWrite1h,
      usd ?? -1,
      usd !== null && isFastTier(call.model, call.pricing ?? {}) ? 1 : 0,
      reportedUsdValue(call.reportedUsd),
      billingCode(call.billing),
      call.missingTokens ? 1 : 0,
    )
  }
  return { mtimeMs: file.mtimeMs, size: file.size, models, calls: flat, stride: STRIDE }
}

/** The session a transcript belongs to: a Claude Code helper's transcript is part of its parent's. */
const SUBAGENT = /^(.*)[\\/]subagents[\\/][^\\/]+\.jsonl$/
export const sessionOf = (path: string): string => {
  const sub = SUBAGENT.exec(path)
  return sub?.[1] === undefined ? path : `${sub[1]}.jsonl`
}
