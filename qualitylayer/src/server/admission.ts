// The server's kept answer to the licence question: asked again after a minute, when a licence file
// changed, and after a key was activated. Requests that arrive together share one check.

import { stampPaths, uncheckedMessage, verify } from "#licence"
import type { Admission } from "../core/licensing-client/contract.ts"
import { type Ctx, err, type Result } from "../ctx.ts"
import { crashLine } from "./crash.ts"

const KEPT_MS = 60_000

async function licenceStamp(ctx: Ctx): Promise<string> {
  const stamps = await Promise.all(
    stampPaths(ctx).map(async (path) => {
      const seen = await ctx.fs.stat?.(path).catch(() => null)
      return seen === null || seen === undefined ? "-" : `${seen.mtimeMs}:${seen.size}`
    }),
  )
  return stamps.join("|")
}

const askAtStartup = (ctx: Ctx) =>
  verify(ctx, { startup: true, onFailure: (cause) => crashLine(ctx.home, "licence", cause) })

export function createAdmission(
  ctx: Ctx,
  ask: (ctx: Ctx) => Promise<Result<unknown>> = askAtStartup,
): Admission {
  let kept: { at: number; result: Result<unknown>; stamp: string } | null = null
  let pending: Promise<Result<unknown>> | null = null
  return {
    invalidate: () => {
      kept = null
    },
    async check() {
      const stamp = await licenceStamp(ctx)
      if (kept !== null && kept.stamp === stamp && Date.now() - kept.at <= KEPT_MS)
        return kept.result
      pending ??= ask(ctx)
        .catch((cause): Result<unknown> => {
          crashLine(ctx.home, "licence", cause)
          return err({ code: "licence_unchecked", message: uncheckedMessage(ctx, cause) })
        })
        .then((result) => {
          kept =
            !result.ok && result.error.code === "licence_unchecked"
              ? null
              : { at: Date.now(), result, stamp }
          return result
        })
        .finally(() => {
          pending = null
        })
      return pending
    },
  }
}
