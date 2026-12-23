// ship: after the final approval, the landing steps; asked again while the pull request is open, its
// triage. Thin parsing over core/next.ts.

import { shipVerb } from "../../core/next.ts"
import { withManagedRunNext } from "../../core/run/bind.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import { SHIP_CREATE_USAGE, shipCreateCmd } from "./ship-create.ts"
import { SHIP_STATUS_USAGE, shipStatusCmd } from "./ship-status.ts"
import { SKIP_USAGE, shipSkipCmd } from "./stage-decide.ts"

export async function shipCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  if (args[0] === "skip") return shipSkipCmd(ctx, args.slice(1))
  if (args[0] === "create") return shipCreateCmd(ctx, args.slice(1))
  if (args[0] === "status") return shipStatusCmd(ctx, args.slice(1))
  if (args.length > 0)
    return err({
      code: "bad_args",
      message: `usage: qualitylayer ship · ${SHIP_STATUS_USAGE} · ${SHIP_CREATE_USAGE} · ${SKIP_USAGE}`,
    })
  return withManagedRunNext(ctx, [], (bound) => shipVerb(bound))
}
