// `qualitylayer done`: the one command after the build. It runs what QualityLayer proves itself, says
// what is missing, hands out the reviewers that are due and opens the person's review. Called again it
// repeats only what is older than the code.

import { type Ctx, err, type Result } from "../../ctx.ts"
import type { DoneOptions, DoneReply } from "./types.ts"

export async function doneVerb(_ctx: Ctx, _options: DoneOptions = {}): Promise<Result<DoneReply>> {
  return err({ code: "bad_args", message: "not built yet" })
}
