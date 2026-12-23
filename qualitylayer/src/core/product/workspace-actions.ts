import { join } from "node:path"
import { err, ok, type Result } from "../../ctx.ts"
import { readNamedDesign } from "../design/store.ts"
import { withProductLock } from "./lock.ts"
import { safeWriteText } from "./safe-fs.ts"
import type { PrdStory, ProductResearchEntry } from "./schema.ts"
import { productDirOf, readProductWorkspace, savePrdDocument, updateProductDocs } from "./store.ts"

export { openInMakekit } from "./makekit-open.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })
const held = (message: string): Result<never> => err({ code: "held", message })

export function productLink(project: string, tab = "prd", record?: string): string {
  return `#/product/${encodeURIComponent(project)}/${tab}${record ? `/${encodeURIComponent(record)}` : ""}`
}

export function findProductStory(stories: PrdStory[], id: string): PrdStory | undefined {
  return stories.find((story) => story.id === id || story.aliases?.includes(id))
}

export type StoryPatch = Partial<
  Pick<PrdStory, "title" | "summary" | "userStory" | "acceptanceCriteria">
>

export function storyPatch(value: Record<string, unknown>): StoryPatch {
  return {
    ...(typeof value.title === "string" && value.title.trim() ? { title: value.title.trim() } : {}),
    ...(typeof value.summary === "string" ? { summary: value.summary } : {}),
    ...(typeof value.userStory === "string" ? { userStory: value.userStory } : {}),
    ...(Array.isArray(value.acceptanceCriteria) &&
    value.acceptanceCriteria.every((item) => typeof item === "string")
      ? { acceptanceCriteria: value.acceptanceCriteria }
      : {}),
  }
}

export async function editProductStory(
  root: string,
  id: string,
  patch: StoryPatch,
  ifMatch?: string,
) {
  return withProductLock(root, async () => {
    const workspace = await readProductWorkspace(root)
    if (!workspace.ok) return workspace
    if (ifMatch !== workspace.data.revision)
      return held(
        `Product changed. Current revision: ${workspace.data.revision}. Read the story before editing.`,
      )
    const story = findProductStory(workspace.data.prd.stories, id)
    if (!story) return bad(`Unknown Product story ${id}`)
    if (Object.keys(patch).length === 0 || JSON.stringify(patch).length > 32_000)
      return bad("Supply a bounded story title, description or acceptance criteria.")
    Object.assign(story, patch)
    const saved = await savePrdDocument(root, workspace.data.prd)
    if (!saved.ok) return saved
    const next = await readProductWorkspace(root)
    return next.ok
      ? ok({ story: findProductStory(next.data.prd.stories, id), revision: next.data.revision })
      : next
  })
}

/** The Product's own design: one of the project's, saved with any other edited fields. */
export async function chooseProductDesign(
  root: string,
  name: string,
  ifMatch?: string,
  fields: Parameters<typeof updateProductDocs>[1] = {},
) {
  const design = await readNamedDesign(root, name)
  if (!design.ok) return design
  return updateProductDocs(root, { ...fields, defaultDesignArtifact: name }, ifMatch)
}

export function resolveResearchReferences(
  entries: ProductResearchEntry[],
  selected: ProductResearchEntry,
) {
  return selected.references.map((reference) => {
    const [id, claimId] = reference.split("#")
    const entry = entries.find((candidate) => candidate.id === id)
    const claim = claimId ? entry?.claims?.find((candidate) => candidate.id === claimId) : undefined
    return { reference, entry, claim, missing: !entry || (claimId !== undefined && !claim) }
  })
}

export async function updateResearchLink(
  root: string,
  insight: string,
  storyId: string,
  link: boolean,
  ifMatch?: string,
) {
  return withProductLock(root, async () => {
    const workspace = await readProductWorkspace(root)
    if (!workspace.ok) return workspace
    if (workspace.data.revision !== ifMatch)
      return held(
        `Product changed. Current revision: ${workspace.data.revision}. Refresh before changing evidence.`,
      )
    if (!workspace.data.research.some((entry) => entry.id === insight))
      return bad(`Unknown research record ${insight}`)
    const story = findProductStory(workspace.data.prd.stories, storyId)
    if (!story) return bad(`Unknown Product story ${storyId}`)
    const links = workspace.data.researchLinks
    const next = new Set(links[story.id] ?? [])
    if (link) next.add(insight)
    else next.delete(insight)
    links[story.id] = [...next]
    const saved = await safeWriteText(
      root,
      join(productDirOf(root), "research-links.json"),
      JSON.stringify(links, null, 2),
    )
    if (!saved.ok) return saved
    const updated = await readProductWorkspace(root)
    return updated.ok
      ? ok({ storyId: story.id, links: [...next], revision: updated.data.revision })
      : updated
  })
}
