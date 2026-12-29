import { err, type Result } from "../../ctx.ts"
import type { ShareReason } from "./types.ts"

/** `retryAfter`: the seconds ShipStatic asks to wait, where it said so. */
export const shareRefused = (reason: ShareReason, message: string, retryAfter = 0): Result<never> =>
  err({ code: "share_refused", reason, message, ...(retryAfter > 0 ? { retryAfter } : {}) })

/** The page is locked. It needs its password, or the one given is not it. */
export const locked = (message: string, tried = false): Result<never> =>
  err({ code: "share_refused", reason: tried ? "wrong_password" : "password", message })

export const damaged = (what: string): Result<never> =>
  shareRefused("damaged", `This page's QualityLayer data is damaged: ${what}. Ask for it again.`)
