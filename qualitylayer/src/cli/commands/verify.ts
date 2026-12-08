// `qualitylayer verify` (deterministic 0-token verification over git diff <base>...HEAD + working
// tree + untracked files: checks, diff-scoped security, Qlty, optional tla-ts/Sonar) and workflow
// verbs `verify judge | recheck | fix | keep-red`.

import type { VerifyVerb } from "../../core/next/verify.ts"
import { type NextPayload, verifyVerbCmd } from "../../core/next.ts"
import { withManagedRunNext } from "../../core/run/bind.ts"
import {
  type DeterministicVerifyReport,
  runDeterministicVerify,
} from "../../core/verify-deterministic.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { withTaskExtras } from "./next.ts"
import { parseArgs } from "./shared.ts"

const VERBS: readonly VerifyVerb[] = ["judge", "recheck", "fix", "keep-red"]

export async function verifyCmd(
  ctx: Ctx,
  args: string[],
): Promise<Result<NextPayload | DeterministicVerifyReport>> {
  const [first, ...rest] = args
  if (first !== undefined && VERBS.includes(first as VerifyVerb)) {
    if (rest.length > 0)
      return err({
        code: "bad_args",
        message:
          "usage: qualitylayer verify [run] [--base <rev>] [--no-security] [--no-qlty] [--no-formal] [--no-checks] · verify judge | recheck | fix | keep-red",
      })
    return withManagedRunNext(ctx, [], async (bound) =>
      withTaskExtras(bound, await verifyVerbCmd(bound, first as VerifyVerb)),
    )
  }
  const flagArgs = first === "run" ? rest : args
  const { positional, flags } = parseArgs(flagArgs, ["base"])
  if (positional.length > 0) {
    return err({
      code: "bad_args",
      message:
        "usage: qualitylayer verify [--base <rev>] [--no-security] [--no-qlty] [--no-formal] [--no-checks] · verify judge | recheck | fix | keep-red",
    })
  }
  const report = await runDeterministicVerify(ctx, {
    base: typeof flags.base === "string" ? flags.base : undefined,
    includeSecurity: flags["no-security"] !== true,
    includeQlty: flags["no-qlty"] !== true,
    includeFormal: flags["no-formal"] !== true,
    includeChecks: flags["no-checks"] !== true,
  })
  return ok(report)
}
