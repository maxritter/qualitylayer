// Auth and origin checks run in serve.ts before this dispatcher. Each lane owns its handler.
import type { Ctx } from "../ctx.ts"
export type InteractionRoute = (
  ctx: Ctx,
  id: string | null,
  path: string[],
  request: Request,
) => Promise<Response | null>
