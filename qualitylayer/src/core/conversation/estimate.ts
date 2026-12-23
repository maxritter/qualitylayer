// What a session has cost so far, estimated at list prices from its token totals and the model in
// force. For the readers that only keep running totals; Claude Code's reader prices each message by
// its own model instead (claude.ts), because a subagent often runs a cheaper one.

import { priceOf } from "../cost/prices.ts"

/** The estimate in USD, or undefined when there is nothing to price: no tokens, no model, no confirmed price. */
export function estimatedUsd(totals: {
  model?: string | undefined
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  serviceTier?: string | undefined
}): number | undefined {
  if (totals.model === undefined) return undefined
  const { input, output, cacheRead, cacheWrite } = totals
  if (input + output + cacheRead + cacheWrite === 0) return undefined
  // A total holds many requests, none of them long: it has no prompt length to charge a long-prompt rate on.
  return (
    priceOf(
      totals.model,
      { input, output, cacheRead, cacheWrite5m: cacheWrite, cacheWrite1h: 0 },
      {
        promptTokens: 0,
        at: Date.now(),
        ...(totals.serviceTier === undefined ? {} : { serviceTier: totals.serviceTier }),
      },
    ) ?? undefined
  )
}
