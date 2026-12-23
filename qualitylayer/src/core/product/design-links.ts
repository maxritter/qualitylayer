// The design screen a Product story is linked to, kept beside the project's own records.

import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { isSafeId } from "../design/schema.ts"
import { designArtifactDir, readDesignDir } from "../design/store.ts"
import { projectRuntimeDir, type RepoRef } from "../paths.ts"
import { type ActiveProductKnowledge, readActiveProductKnowledge } from "./knowledge.ts"
import { fingerprint } from "./library-files.ts"
import { withProductLock } from "./lock.ts"
import { findProductStory } from "./workspace-actions.ts"

export type ProductDesignLink = { artifact: string; screenId: string; label: string }
type Links = Record<string, ProductDesignLink>
type Story = NonNullable<ReturnType<typeof findProductStory>>

const linksFolder = (ctx: Ctx, repo: RepoRef) =>
  join(projectRuntimeDir(ctx, repo.id), "product-design-links")

const linksFile = (ctx: Ctx, repo: RepoRef, context: string | null, product: string) =>
  join(linksFolder(ctx, repo), `${fingerprint([repo.root, context ?? product]).slice(0, 32)}.json`)

export async function readProductDesignLinks(
  ctx: Ctx,
  repo: RepoRef,
  context: string | null,
  product: string,
): Promise<Links> {
  const file = linksFile(ctx, repo, context, product)
  return (await ctx.fs.exists(file)) ? (JSON.parse(await ctx.fs.readFile(file)) as Links) : {}
}

/** The active Product's story and every link; `current` is the source an edit is held to. */
export async function storyDesign(ctx: Ctx, repo: RepoRef, storyId: string) {
  const current = await readActiveProductKnowledge(ctx, repo)
  if (!current.ok) return current
  const { source, product, prd } = current.data
  const story = findProductStory(prd.stories, storyId)
  if (!story) return err({ code: "bad_args", message: "This story has moved or was removed." })
  const links = await readProductDesignLinks(ctx, repo, source.contextId, product.id)
  return ok({ current: current.data, story, links })
}

/** Holds an edit to the Product and the link its caller read, then writes what `change` leaves. */
async function changeLinks<T>(
  ctx: Ctx,
  repo: RepoRef,
  storyId: string,
  held: Record<string, unknown>,
  change: (links: Links, story: Story, current: ActiveProductKnowledge) => Promise<Result<T>>,
): Promise<Result<T>> {
  return withProductLock(repo.root, async () => {
    const read = await storyDesign(ctx, repo, storyId)
    if (!read.ok) return read
    const { current, story, links } = read.data
    const { source, product } = current
    if (
      source.contextId !== (held.contextId ?? null) ||
      (source.mode === "linked" && source.revision !== held.sourceRevision)
    )
      return err({
        code: "held",
        message: "This Product changed. Reopen the story to link its design.",
      })
    if (JSON.stringify(links[story.id] ?? null) !== JSON.stringify(held.previous ?? null))
      return err({
        code: "held",
        message: "This story’s design link changed. Reopen the story before linking again.",
      })
    const changed = await change(links, story, current)
    if (!changed.ok) return changed
    await ctx.fs.mkdir(linksFolder(ctx, repo))
    await ctx.fs.atomicWrite(
      linksFile(ctx, repo, source.contextId, product.id),
      JSON.stringify(links),
    )
    return changed
  })
}

export async function saveProductDesignLink(
  ctx: Ctx,
  repo: RepoRef,
  storyId: string,
  payload: Record<string, unknown>,
): Promise<Result<ProductDesignLink>> {
  const { artifact, screenId } = payload
  if (typeof artifact !== "string" || !isSafeId(screenId) || !isSafeId(storyId))
    return err({ code: "bad_args", message: "Choose an existing design and screen." })
  return changeLinks(ctx, repo, storyId, payload, async (links, story) => {
    const dir = designArtifactDir(repo.root, artifact)
    if (!dir.ok) return dir
    const design = await readDesignDir(dir.data, repo.root)
    if (!design.ok) return design
    const screen = design.data.model.screens[screenId]
    if (!screen)
      return err({ code: "bad_args", message: "Choose a screen in the selected design." })
    const selected = { artifact, screenId, label: screen.name }
    links[story.id] = selected
    return ok(selected)
  })
}

export async function removeProductDesignLink(
  ctx: Ctx,
  repo: RepoRef,
  storyId: string,
  held: { contextId: string | null; sourceRevision: string; previous: ProductDesignLink },
): Promise<Result<ProductDesignLink>> {
  return changeLinks(ctx, repo, storyId, held, async (links, story) => {
    delete links[story.id]
    return ok(held.previous)
  })
}
