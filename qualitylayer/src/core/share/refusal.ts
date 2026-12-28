import { err, type Result } from "../../ctx.ts"
import type { ShareReason } from "./types.ts"

/** `retryAfter`: the seconds ShipStatic asks to wait, where it said so. */
export const shareRefused = (reason: ShareReason, message: string, retryAfter = 0): Result<never> =>
  err({ code: "share_refused", reason, message, ...(retryAfter > 0 ? { retryAfter } : {}) })

export const damaged = (what: string): Result<never> =>
  shareRefused("damaged", `This page's QualityLayer data is damaged: ${what}. Ask for it again.`)
