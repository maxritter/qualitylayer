import { join } from "node:path"
import { isSafeId } from "../core/design/schema.ts"
import { designArtifactDir, readDesignDir } from "../core/design/store.ts"
import { projectRuntimeDir } from "../core/paths.ts"
import { readActiveProductKnowledge } from "../core/product/knowledge.ts"
import { fingerprint } from "../core/product/library-files.ts"
import { withProductLock } from "../core/product/lock.ts"
import { findProductStory } from "../core/product/workspace-actions.ts"
import { err, ok } from "../ctx.ts"
import type { ProductRouteContext } from "./serve-product-handlers.ts"

export type ProductDesignLink = { artifact: string; screenId: string; label: string }

function linksFile(rc: ProductRouteContext, context: string | null, product: string) {
  return `${fingerprint([rc.repoRoot, context ?? product]).slice(0, 32)}.json`
}

function linksFolder(rc: ProductRouteContext) {
  return join(projectRuntimeDir(rc.ctx, rc.repoRef.id), "product-design-links")
}

export async function readProductDesignLinks(
  rc: ProductRouteContext,
  context: string | null,
  product: string,
) {
  const file = join(linksFolder(rc), linksFile(rc, context, product))
  if (!(await rc.ctx.fs.exists(file))) return {} as Record<string, ProductDesignLink>
  return JSON.parse(await rc.ctx.fs.readFile(file)) as Record<string, ProductDesignLink>
}

export async function saveProductDesignLink(
  rc: ProductRouteContext,
  storyId: string,
  payload: Record<string, unknown>,
) {
  const { artifact, screenId, contextId, sourceRevision, previous } = payload
  if (typeof artifact !== "string" || !isSafeId(screenId) || !isSafeId(storyId))
    return err({ code: "bad_args", message: "Choose an existing design and screen." })

  return withProductLock(rc.repoRoot, async () => {
    const current = await readActiveProductKnowledge(rc.ctx, rc.repoRef)
    if (!current.ok) return current
    const { source, product, prd } = current.data
    if (
      source.contextId !== (contextId ?? null) ||
      (source.mode === "linked" && source.revision !== sourceRevision)
    )
      return err({
        code: "held",
        message: "This Product changed. Reopen the story to link its design.",
      })
    const story = findProductStory(prd.stories, storyId)
    if (!story) return err({ code: "bad_args", message: "This story has moved or was removed." })
    const dir = designArtifactDir(rc.repoRoot, artifact)
    if (!dir.ok) return dir
    const design = await readDesignDir(dir.data, rc.repoRoot)
    if (!design.ok) return design
    const screen = design.data.model.screens[screenId]
    if (!screen)
      return err({ code: "bad_args", message: "Choose a screen in the selected design." })
    const links = await readProductDesignLinks(rc, source.contextId, product.id)
    if (JSON.stringify(links[story.id] ?? null) !== JSON.stringify(previous ?? null))
      return err({
        code: "held",
        message: "This story’s design link changed. Reopen the story before linking again.",
      })
    const selected = { artifact, screenId, label: screen.name }
    links[story.id] = selected
    await rc.ctx.fs.mkdir(linksFolder(rc))
    await rc.ctx.fs.atomicWrite(
      join(linksFolder(rc), linksFile(rc, source.contextId, product.id)),
      JSON.stringify(links),
    )
    return ok(selected)
  })
}
