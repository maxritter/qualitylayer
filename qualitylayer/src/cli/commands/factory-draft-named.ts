// The factory a draft command names, and where its draft lies.

import { canonicalFactoryId, galleryNames, unknownFactory } from "../../core/factory/discovery.ts"
import { type DraftPlace, factoryDraftDirOf } from "../../core/factory/draft.ts"
import { type Ctx, ok } from "../../ctx.ts"
import { bad } from "./factory-cli-shared.ts"
import { repoAt } from "./factory-control-cmds.ts"

/** Where a draft of this factory lies. */
export const draftFolder = (ctx: Ctx, place: DraftPlace, factory: string): string =>
  factoryDraftDirOf(ctx, {
    kind: "factory",
    project: place.projectId,
    checkout: place.checkoutId,
    factory,
    request: "",
  }) ?? ""

/** Why there is no draft to work on, with the command that helps. */
export const noDraft = (factory: string) =>
  bad(
    factory.startsWith("ql/")
      ? `${factory} is built in and has no draft. Copy it first: qualitylayer factory copy ${factory} --as <name>`
      : `There is no draft of ${factory}. Begin one: qualitylayer factory draft begin ${factory}`,
  )

/** The checkout and the factory a draft command names. */
export async function draftable(ctx: Ctx, ref: string | undefined, usage: string) {
  if (!ref) return bad(`usage: ${usage}`)
  const factory = canonicalFactoryId(ref)
  if (galleryNames().some((name) => factory === `ql/${name}`)) return noDraft(factory)
  const here = await repoAt(ctx)
  if (here.ok && factory.startsWith("ql/"))
    return bad(await unknownFactory(ctx, here.data.root, factory))
  return here.ok ? ok({ place: here.data, factory }) : here
}
