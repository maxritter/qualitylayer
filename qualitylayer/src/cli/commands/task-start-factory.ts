// The factory a new task starts with: its gate mode and its own parameters.

import { canonicalFactoryId, loadFactoryForCheckout } from "../../core/factory/discovery.ts"
import {
  normalizeControls,
  parseAssignments,
  validateLaunchParameters,
} from "../../core/factory/overlay-defaults.ts"
import { checkoutIdOf } from "../../core/factory-runtime/paths.ts"
import { type RepoRef, resolveBoundRepo } from "../../core/paths.ts"
import { loosenedRun, mayLoosen, typedAs } from "../../core/run/asked-to-loosen.ts"
import type { Said } from "../../core/run/person-asked.ts"
import { resolveTaskLaunch, withTaskLaunch } from "../../core/task/factory-start.ts"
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

type LaunchChoices = Pick<
  Parameters<typeof resolveTaskLaunch>[2],
  "factoryId" | "gateMode" | "parameters"
>

/** The approvals and reviews a start gives up that the same factory would have by itself. */
export async function launchLoosens(
  ctx: Ctx,
  repo: RepoRef,
  { factoryId, gateMode, parameters }: LaunchChoices,
): Promise<string[]> {
  if (gateMode === undefined && parameters === undefined) return []
  const factory = factoryId === undefined ? {} : { factoryId }
  const chosen = { ...factory, ...(gateMode && { gateMode }), ...(parameters && { parameters }) }
  const before = await resolveTaskLaunch(ctx, repo, factory)
  const after = await resolveTaskLaunch(ctx, repo, chosen)
  return loosenedRun(before.factoryRun, after.factoryRun)
}

/**
 * The context carrying the chosen factory, gate mode and parameters (as given when none is chosen), and the person's
 * message that allowed what they give up. */
export async function launchContext(
  ctx: Ctx,
  input: ParsedTaskStart,
): Promise<Result<{ ctx: Ctx; said: Said | null }>> {
  if (!input.factoryId && !input.gateMode && input.params.length === 0)
    return ok({ ctx, said: null })
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  try {
    const parameters =
      input.params.length > 0
        ? await launchParameters(ctx, repo.data, input.factoryId, input.params)
        : undefined
    const options = { ...input, ...(parameters ? { parameters } : {}) }
    const less = await launchLoosens(ctx, repo.data, options)
    const command = typedAs(["task", "start", ...input.typed])
    const agreed = await mayLoosen(ctx, less, {
      asked: input.asked,
      command,
      acts: { names: [input.title ?? "", input.said] },
    })
    return agreed.ok
      ? ok({ ctx: await withTaskLaunch(ctx, repo.data, options), said: agreed.data })
      : agreed
  } catch (cause) {
    return err({
      code: "bad_args",
      message: cause instanceof Error ? cause.message : String(cause),
    })
  }
}
