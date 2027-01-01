// The factory a new task starts with: its gate mode and its own parameters.

import { canonicalFactoryId, loadFactoryForCheckout } from "../../core/factory/discovery.ts"
import { givenUpSince } from "../../core/factory/draft-plan.ts"
import {
  normalizeControls,
  parseAssignments,
  validateLaunchParameters,
} from "../../core/factory/overlay-defaults.ts"
import { checkoutIdOf } from "../../core/factory-runtime/paths.ts"
import { type RepoRef, resolveBoundRepo, resolveRepo } from "../../core/paths.ts"
import {
  FINAL_APPROVAL,
  fewerApprovals,
  loosenedRun,
  mayLoosen,
  typedAs,
} from "../../core/run/asked-to-loosen.ts"
import type { Said } from "../../core/run/person-asked.ts"
import { resolveTaskLaunch, withTaskLaunch } from "../../core/task/factory-start.ts"
import { isOneStepType } from "../../core/task/kinds.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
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

/**
 * What the factory itself gave up since the person last accepted it here: its files were edited, or what
 * they inherit changed, and no word of theirs is on record for it.
 */
async function changedLoosens(
  ctx: Ctx,
  repo: RepoRef,
  factoryId: string | undefined,
): Promise<string[]> {
  const id = canonicalFactoryId(factoryId ?? (await defaultFactoryFor(ctx, repo.id)))
  if (id.startsWith("ql/")) return []
  const place = { projectId: repo.id, checkoutId: checkoutIdOf(repo.root), root: repo.root }
  return givenUpSince(ctx, place, id)
}

/**
 * What a start gives up: approvals the person's usual factory asks for, what the chosen one has by itself,
 * and what its own files no longer ask.
 */
export async function launchLoosens(
  ctx: Ctx,
  repo: RepoRef,
  { factoryId, gateMode, parameters }: LaunchChoices,
): Promise<string[]> {
  const factory = factoryId === undefined ? {} : { factoryId }
  const named = [
    ...(factoryId === undefined ? [] : await namedLoosens(ctx, repo, factoryId)),
    ...(await changedLoosens(ctx, repo, factoryId)),
  ]
  if (gateMode === undefined && parameters === undefined) return [...new Set(named)]
  const chosen = { ...factory, ...(gateMode && { gateMode }), ...(parameters && { parameters }) }
  const before = await resolveTaskLaunch(ctx, repo, factory)
  const after = await resolveTaskLaunch(ctx, repo, chosen)
  return [...new Set([...named, ...loosenedRun(before.factoryRun, after.factoryRun)])]
}

/** The approvals that go when this factory takes the place of the one tasks start with here. */
async function namedLoosens(ctx: Ctx, repo: RepoRef, factoryId: string): Promise<string[]> {
  const chosen = await resolveTaskLaunch(ctx, repo, { factoryId })
  const own = canonicalFactoryId(await defaultFactoryFor(ctx, repo.id))
  // A default that no longer loads starts nothing: Standard is what the person had before it.
  const usual = await resolveTaskLaunch(ctx, repo, { factoryId: own }).catch(() =>
    resolveTaskLaunch(ctx, repo, { factoryId: STANDARD_FACTORY_ID }),
  )
  return fewerApprovals(usual.factoryRun, chosen.factoryRun)
}

/** The approvals another default factory gives up, for the repository this runs in. */
export async function defaultLoosens(ctx: Ctx, ref: unknown): Promise<string[]> {
  if (typeof ref !== "string" || ref.trim() === "default") return []
  const repo = await resolveRepo(ctx)
  // One that does not load here starts nothing.
  return repo.ok ? namedLoosens(ctx, repo.data, canonicalFactoryId(ref.trim())).catch(() => []) : []
}

/**
 * The context carrying the chosen factory, gate mode and parameters (as given when none is chosen), and the person's
 * message that allowed what they give up. */
export async function launchContext(
  ctx: Ctx,
  input: ParsedTaskStart,
): Promise<Result<{ ctx: Ctx; said: Said | null }>> {
  const chosen = Boolean(input.factoryId || input.gateMode || input.params.length > 0)
  // A chat or a review goes through no factory of its own choice.
  if (!chosen && isOneStepType(input.chosenType)) return ok({ ctx, said: null })
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return chosen ? repo : ok({ ctx, said: null })
  try {
    const parameters =
      input.params.length > 0
        ? await launchParameters(ctx, repo.data, input.factoryId, input.params)
        : undefined
    const options = { ...input, ...(parameters ? { parameters } : {}) }
    const given = await launchLoosens(ctx, repo.data, options)
    const less = input.finalLetGo ? [...new Set([...given, FINAL_APPROVAL])] : given
    const command = typedAs(["task", "start", ...input.typed])
    const agreed = await mayLoosen(ctx, less, {
      asked: input.asked,
      command,
      acts: { names: [input.title ?? "", input.said] },
    })
    if (!agreed.ok) return agreed
    const launched = chosen ? await withTaskLaunch(ctx, repo.data, options) : ctx
    return ok({ ctx: launched, said: agreed.data })
  } catch (cause) {
    return err({
      code: "bad_args",
      message: cause instanceof Error ? cause.message : String(cause),
    })
  }
}
