import { checkDesignModel } from "../core/design/checks.ts"
import { designArtifactDir, readDesignDir } from "../core/design/store.ts"
import { readProductDesignLinks } from "../core/product/design-links.ts"
import { buildAgentDocs } from "../core/product/dual-doc.ts"
import { readActiveProductKnowledge } from "../core/product/knowledge.ts"
import { productIsLinked } from "../core/product/library.ts"
import { formatPrinciplesMarkdown } from "../core/product/schema.ts"
import { hasProductWorkspace, readProductWorkspace } from "../core/product/store.ts"
import { enrichPrdWithTasks } from "../core/product/story-status.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import { json } from "./http-result.ts"

export type ProductRouteContext = {
  ctx: Ctx
  projectId: string
  projectName: string
  repoRoot: string
  repoRef: { id: string; root: string; commonDir: string }
}

async function resolveScreenNames(
  repoRoot: string,
  artifactName: string | undefined,
): Promise<Record<string, string>> {
  if (!artifactName) return {}
  const dirRes = designArtifactDir(repoRoot, artifactName)
  if (!dirRes.ok) return {}
  const design = await readDesignDir(dirRes.data, repoRoot)
  if (!design.ok) return {}
  const names: Record<string, string> = {}
  for (const [id, screen] of Object.entries(design.data.model.screens)) {
    if (screen?.name) names[id] = screen.name
  }
  return names
}

async function linkedProductStatus(rc: ProductRouteContext): Promise<Response> {
  const result = await readActiveProductKnowledge(rc.ctx, rc.repoRef)
  if (!result.ok) return json(result)
  const { source, product, prd, design, research, researchLinks, initiatives, principles } =
    result.data
  const principlesMd = formatPrinciplesMarkdown(principles)
  const docs = buildAgentDocs(product, principles, principlesMd)
  const enrichedPrd = await enrichPrdWithTasks(rc.ctx, rc.repoRef, prd, source.contextId)
  return json(
    ok({
      initialized: true,
      projectId: rc.repoRef.id,
      projectName: rc.projectName,
      contextId: source.contextId ?? undefined,
      revision: source.revision,
      linkedSource: source,
      designLinks: await readProductDesignLinks(rc.ctx, rc.repoRef, source.contextId, product.id),
      product,
      prd: enrichedPrd,
      research,
      researchLinks,
      initiatives,
      principles,
      principlesMd,
      screenNames: Object.fromEntries(
        Object.values(design?.screens ?? {}).map(({ id, name }) => [id, name]),
      ),
      flows: design?.flows,
      agentDocs: { ...docs, stale: false },
    }),
  )
}

async function linkedDesign(rc: ProductRouteContext, identity: string, revision: string) {
  const live = await readActiveProductKnowledge(rc.ctx, rc.repoRef)
  if (!live.ok) return json(live)
  const { source, product, design } = live.data
  if (source.mode !== "linked" || source.identity !== identity)
    return json(err({ code: "not_owner", message: "This MakeKit copy is no longer linked." }))
  if (source.revision !== revision)
    return json(
      err({
        code: "held",
        message: "The linked design changed. Open the screen again from Product.",
      }),
    )
  if (!design) return json(err({ code: "held", message: "This Product has no design." }))
  return json(
    ok({
      name: product.name,
      revision,
      model: { ...design, fixtures: { ...design.fixtures, product: { name: product.name } } },
    }),
  )
}

async function handleGetStatus(rc: ProductRouteContext): Promise<Response> {
  if (await productIsLinked(rc.repoRoot)) return linkedProductStatus(rc)
  if (!(await hasProductWorkspace(rc.repoRoot))) {
    return json(ok({ initialized: false, projectId: rc.repoRef.id, projectName: rc.projectName }))
  }
  const loaded = await readProductWorkspace(rc.repoRoot)
  if (!loaded.ok) return json(loaded)
  const [enrichedPrd, screenNames] = await Promise.all([
    enrichPrdWithTasks(rc.ctx, rc.repoRef, loaded.data.prd, loaded.data.contextId ?? null),
    resolveScreenNames(rc.repoRoot, loaded.data.product.defaultDesignArtifact),
  ])
  return json(
    ok({
      initialized: true,
      contextId: loaded.data.contextId,
      projectId: rc.repoRef.id,
      projectName: rc.projectName,
      revision: loaded.data.revision,
      designLinks: await readProductDesignLinks(
        rc.ctx,
        rc.repoRef,
        loaded.data.contextId ?? null,
        loaded.data.product.id,
      ),
      product: loaded.data.product,
      principles: loaded.data.principles,
      principlesMd: loaded.data.principlesMd,
      initiatives: loaded.data.initiatives,
      research: loaded.data.research,
      researchLinks: loaded.data.researchLinks,
      prd: enrichedPrd,
      screenNames,
      agentDocs: loaded.data.agentDocs,
    }),
  )
}

async function checkLinkedProduct(rc: ProductRouteContext): Promise<Response> {
  const linked = await readActiveProductKnowledge(rc.ctx, rc.repoRef)
  if (!linked.ok) return json(linked)
  return linked.data.design
    ? json(ok({ ...checkDesignModel(linked.data.design), autoSyncedAgentDocs: false }))
    : json(ok({ findings: [], checkedScreens: 0, checkedFlows: 0, autoSyncedAgentDocs: false }))
}

async function handleGetCheck(rc: ProductRouteContext): Promise<Response> {
  if (await productIsLinked(rc.repoRoot)) return checkLinkedProduct(rc)
  const loaded = await readProductWorkspace(rc.repoRoot)
  if (!loaded.ok) return json(loaded)
  const agentDocsStale = loaded.data.agentDocs.stale
  const art = loaded.data.product.defaultDesignArtifact
  if (!art) {
    return json(
      ok({
        ok: true,
        autoSyncedAgentDocs: false,
        agentDocsStale,
        findings: [],
        checkedScreens: 0,
        checkedFlows: 0,
      }),
    )
  }
  return checkDefaultDesign(rc, art, agentDocsStale)
}

async function checkDefaultDesign(
  rc: ProductRouteContext,
  art: string,
  agentDocsStale: boolean,
): Promise<Response> {
  const dirRes = designArtifactDir(rc.repoRoot, art)
  if (!dirRes.ok) return json(dirRes)
  const design = await readDesignDir(dirRes.data, rc.repoRoot)
  if (!design.ok) return json(design)
  return json(
    ok({
      ...checkDesignModel(design.data.model),
      artifact: art,
      autoSyncedAgentDocs: false,
      agentDocsStale,
    }),
  )
}

async function handleGetPrd(rc: ProductRouteContext): Promise<Response> {
  const loaded = await readProductWorkspace(rc.repoRoot)
  if (!loaded.ok) return json(loaded)
  const { prd, contextId } = loaded.data
  return json(ok(await enrichPrdWithTasks(rc.ctx, rc.repoRef, prd, contextId ?? null)))
}

export async function handleProductGet(
  rc: ProductRouteContext,
  rest: string[],
): Promise<Response | null> {
  const [action, identity, revision] = rest
  if (action === "linked-design" && identity && revision)
    return linkedDesign(rc, identity, revision)
  if (action === undefined || action === "status") return handleGetStatus(rc)
  if (action === "prd") return handleGetPrd(rc)
  if (action === "check") return handleGetCheck(rc)
  return null
}
