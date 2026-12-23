import type { Ctx } from "../../ctx.ts"
import { factoryEngine } from "../factory/index.ts"
import { checkoutIdOf } from "../factory-runtime/paths.ts"
import type { RepoRef } from "../paths.ts"
import type { BoardCard } from "./types.ts"

export function factorySelectionOf(repo: RepoRef, card: BoardCard) {
  if (!card.factory) return undefined
  return {
    ref: {
      projectId: repo.id,
      checkoutId: checkoutIdOf(repo.root),
      factoryId: card.factory.id,
    },
    definitionDigest: "",
    overlayRevision: "",
    parameters: card.factory.parameters ?? {},
  }
}

export async function pinFactory(
  ctx: Ctx,
  card: BoardCard,
  selection: NonNullable<ReturnType<typeof factorySelectionOf>>,
) {
  try {
    return await factoryEngine.pinFactoryClosure(ctx, selection, {
      kind: "manual",
      by: "board",
      boardCardId: card.id,
    })
  } catch (error) {
    throw new Error(
      `Could not pin factory "${selection.ref.factoryId}" for board card "${card.title}": ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }
}
