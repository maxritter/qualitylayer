// The factory of a Board card: `--factory <ref|default>` and `--param <key>=<value>`.

import type { BoardAction, BoardCard } from "../../core/board/types.ts"
import { canonicalFactoryId } from "../../core/factory/discovery.ts"
import type { RepoRef } from "../../core/paths.ts"
import type { Ctx } from "../../ctx.ts"
import { taskFactoryProblem } from "../../server/api-projects.ts"
import { defaultFactoryFor } from "../../server/factory-control.ts"
import { launchLoosens, launchParameters } from "./task-start-factory.ts"

/** The card's new choice: null follows the default, undefined leaves it. Without `--factory`, parameters add to the card's own. */
export async function cardFactory(
  ctx: Ctx,
  repo: RepoRef,
  {
    named,
    params,
    card,
  }: { named: string | undefined; params: readonly string[]; card?: BoardCard | undefined },
  /** Throws unless the person asked for what the given parameters take away. */
  agreed: (less: string[]) => Promise<void>,
): Promise<BoardAction["factory"]> {
  // A start on the card's own factory gives up what that factory asks less than the usual one.
  if (named === undefined && params.length === 0) {
    await agreed(await launchLoosens(ctx, repo, { factoryId: card?.factory?.id }))
    return undefined
  }
  if (named === "default" && params.length === 0) return null
  const own = named === undefined ? card?.factory : undefined
  const id =
    named === undefined || named === "default"
      ? (own?.id ?? (await defaultFactoryFor(ctx, repo.id)))
      : canonicalFactoryId(named)
  const problem = await taskFactoryProblem(ctx, repo.id, id, [repo.root])
  if (problem !== null) throw Error(problem)
  const given = params.length > 0 ? await launchParameters(ctx, repo, id, params) : undefined
  await agreed(await launchLoosens(ctx, repo, { factoryId: id, parameters: given }))
  const parameters = { ...own?.parameters, ...given }
  return { id, ...(Object.keys(parameters).length > 0 ? { parameters } : {}) }
}
