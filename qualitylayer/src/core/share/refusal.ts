import { err, type Result } from "../../ctx.ts"
import type { ShareReason } from "./types.ts"

export const shareRefused = (reason: ShareReason, message: string): Result<never> =>
  err({ code: "share_refused", reason, message })

export const damaged = (what: string): Result<never> =>
  shareRefused("damaged", `This page's QualityLayer data is damaged: ${what}. Ask for it again.`)
