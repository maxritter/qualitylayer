// The one question before QualityLayer runs work: is this machine entitled? The command table and
// the server ask it here. The server keeps its answer in `ctx.admission`; without one the licence
// part itself answers, so a forgotten answer is never a yes.

import { verify } from "#licence"
import type { Ctx, Result } from "../../ctx.ts"

export function admit(ctx: Ctx): Promise<Result<unknown>> {
  return ctx.admission?.check() ?? verify(ctx)
}

/** The same question for code whose refusals are thrown: the message says why and what to do. */
export async function requireAdmission(ctx: Ctx): Promise<void> {
  const admitted = await admit(ctx)
  if (!admitted.ok) throw new Error(admitted.error.message)
}
