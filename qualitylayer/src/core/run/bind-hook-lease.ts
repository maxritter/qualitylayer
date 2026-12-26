import { realpathSync } from "node:fs"
import type { Ctx } from "../../ctx.ts"
import { currentBranch } from "../git/repo.ts"
import type { RunRecord } from "./contracts.ts"
import { refreshRunLeases } from "./lease.ts"

/** Moves the run's lease to the native session and the checkout one of its hooks showed. */
export async function applyHookLeaseClaim(
  ctx: Ctx,
  run: RunRecord,
  capturedSession: string | undefined,
  leadCheckout: string | undefined,
): Promise<void> {
  if (!capturedSession && !leadCheckout) return
  const claim: Partial<Pick<RunRecord, "nativeSession" | "cwd" | "branch">> = capturedSession
    ? { nativeSession: capturedSession }
    : {}
  if (leadCheckout) {
    const actual = realpathSync(leadCheckout)
    const [originalCommon, actualCommon, root] = await Promise.all([
      ctx.git.commonDir(run.cwd),
      ctx.git.commonDir(actual),
      ctx.git.topLevel(actual),
    ])
    const sameRepo =
      Boolean(originalCommon) &&
      Boolean(actualCommon) &&
      Boolean(root) &&
      realpathSync(originalCommon as string) === realpathSync(actualCommon as string)
    if (!sameRepo)
      throw new Error("The native checkout is not a worktree of this run's original repository")
    claim.cwd = realpathSync(root as string)
    claim.branch = (await currentBranch(ctx, claim.cwd)) ?? undefined
  }
  await refreshRunLeases(ctx, run, claim)
}
