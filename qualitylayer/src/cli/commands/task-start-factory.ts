// The factory a new task starts with: its gate mode and its own parameters.

import { canonicalFactoryId, loadFactoryForCheckout } from "../../core/factory/discovery.ts"
import {
  normalizeControls,
  parseAssignments,
  validateLaunchParameters,
} from "../../core/factory/overlay-defaults.ts"
import { checkoutIdOf } from "../../core/factory-runtime/paths.ts"
import { type RepoRef, resolveBoundRepo } from "../../core/paths.ts"
import { withTaskLaunch } from "../../core/task/factory-start.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { defaultFactoryFor } from "../../server/factory-control.ts"
import type { ParsedTaskStart } from "./task-start-args.ts"

/** `--param` pairs typed and checked against the factory the task will start with. */
export async function launchParameters(
  ctx: Ctx,
  repo: RepoRef,
  factoryId: string | undefined,
  pairs: readonly string[],
) {
  const id = canonicalFactoryId(factoryId ?? (await defaultFactoryFor(ctx, repo.id)))
  const { spec } = await loadFactoryForCheckout(ctx, repo.root, {
    projectId: repo.id,
    checkoutId: checkoutIdOf(repo.root),
    factoryId: id,
  })
  return validateLaunchParameters(spec, normalizeControls(parseAssignments(spec, pairs)))
}

/** The context carrying the chosen factory, gate mode and parameters; as given when none is chosen. */
export async function launchContext(ctx: Ctx, input: ParsedTaskStart): Promise<Result<Ctx>> {
  if (!input.factoryId && !input.gateMode && input.params.length === 0) return ok(ctx)
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  try {
    const parameters =
      input.params.length > 0
        ? await launchParameters(ctx, repo.data, input.factoryId, input.params)
        : undefined
    return ok(
      await withTaskLaunch(ctx, repo.data, { ...input, ...(parameters ? { parameters } : {}) }),
    )
  } catch (cause) {
    return err({
      code: "bad_args",
      message: cause instanceof Error ? cause.message : String(cause),
    })
  }
}
