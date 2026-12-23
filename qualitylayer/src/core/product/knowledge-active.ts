import { realpath } from "node:fs/promises"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { DesignModel } from "../design/schema.ts"
import { designArtifactDir, readDesignDir } from "../design/store.ts"
import type { RepoRef } from "../paths.ts"
import { ProductLinkAuthorityError, readLinkedProduct } from "./library.ts"
import {
  CONTEXT_PATH,
  fingerprint,
  type ProductContext,
  parseContext,
  readWorkspaceFile,
} from "./library-files.ts"
import { readProductSnapshot } from "./lock.ts"
import {
  type PrdDocument,
  type ProductDoc,
  type ProductInitiative,
  type ProductPrinciple,
  type ProductResearchEntry,
  parsePrinciplesMarkdown,
} from "./schema.ts"
import { readProductWorkspace } from "./store.ts"

export type ProductKnowledgeSource = {
  identity: string
  contextId: string | null
  revision: string
  mode: "linked" | "editable"
  label: string
  freshness: "current"
}

export type ActiveProductKnowledge = {
  source: ProductKnowledgeSource
  product: ProductDoc
  principles: ProductPrinciple[]
  initiatives: ProductInitiative[]
  prd: PrdDocument
  research: ProductResearchEntry[]
  researchLinks: Record<string, string[]>
  design?: DesignModel
}

type SourceBase = Pick<ProductKnowledgeSource, "identity" | "contextId" | "freshness">

async function linkedKnowledge(
  ctx: Ctx,
  repo: RepoRef,
  context: ProductContext,
  base: SourceBase,
): Promise<ActiveProductKnowledge> {
  const live = await readLinkedProduct(ctx, repo, context)
  const { product, prd, design, research, initiatives, principlesMd, revision } = live
  return {
    source: { ...base, revision, mode: "linked", label: `MakeKit · ${product.name}` },
    product,
    prd,
    design,
    research,
    initiatives,
    researchLinks: {},
    principles: parsePrinciplesMarkdown(principlesMd),
  }
}

async function readDesign(
  root: string,
  artifact: string | undefined,
): Promise<Result<{ model?: DesignModel; revision?: string }>> {
  if (!artifact) return ok({})
  const dir = designArtifactDir(root, artifact)
  if (!dir.ok) return dir
  return readDesignDir(dir.data, root)
}

async function localKnowledge(
  repo: RepoRef,
  context: ProductContext | null,
  base: SourceBase,
): Promise<Result<ActiveProductKnowledge>> {
  const local = await readProductWorkspace(repo.root)
  if (!local.ok) return local
  const { product, principles, initiatives, prd, research, researchLinks } = local.data
  const design = await readDesign(repo.root, context?.artifact ?? product.defaultDesignArtifact)
  if (!design.ok) return design
  return ok({
    source: {
      ...base,
      revision: fingerprint([local.data.revision, design.data.revision]),
      mode: "editable",
      label: product.name,
    },
    product,
    principles,
    initiatives,
    prd,
    research,
    researchLinks,
    design: design.data.model,
  })
}

export function readActiveProductKnowledge(
  ctx: Ctx,
  repo: RepoRef,
): Promise<Result<ActiveProductKnowledge>> {
  return readProductSnapshot<ActiveProductKnowledge>(repo.root, async () => {
    try {
      const context = parseContext(await readWorkspaceFile(repo.root, CONTEXT_PATH))
      const contextId = context?.id ?? null
      const identity = fingerprint([repo.id, await realpath(repo.root), contextId]).slice(0, 24)
      const base: SourceBase = { identity, contextId, freshness: "current" }
      return context?.mode === "linked"
        ? ok(await linkedKnowledge(ctx, repo, context, base))
        : await localKnowledge(repo, context, base)
    } catch (error) {
      if (error instanceof ProductLinkAuthorityError)
        return err({ code: "not_owner", message: error.message })
      return err({
        code: "held",
        message:
          error instanceof Error ? error.message : "Product is unavailable. Reopen this project.",
      })
    }
  })
}
