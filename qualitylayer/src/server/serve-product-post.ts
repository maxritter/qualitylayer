import { startBoardStory } from "../core/board/story.ts"
import { parseProductChange, previewIdea } from "../core/product/catalog.ts"
import { saveProductDesignLink } from "../core/product/design-links.ts"
import { compareMakekitFolder } from "../core/product/import-makekit.ts"
import { readActiveProductKnowledge } from "../core/product/knowledge.ts"
import {
  activeProductSource,
  applyMakekitWithLibrary,
  changeProduct,
  importMakekitWithLibrary,
  initProductWithLibrary,
  productIsLinked,
} from "../core/product/library.ts"
import { isMakekitInstalled } from "../core/product/makekit-availability.ts"
import { strings } from "../core/product/makekit-records.ts"
import { syncPrdFromDesignArtifact } from "../core/product/prd.ts"
import type { ProductDoc, ProductInitiative, ProductPersona } from "../core/product/schema.ts"
import { saveInitiative, syncProductAgentDocs, updateProductDocs } from "../core/product/store.ts"
import { enrichPrdWithTasks } from "../core/product/story-status.ts"
import {
  chooseProductDesign,
  editProductStory,
  openInMakekit,
  storyPatch,
  updateResearchLink,
} from "../core/product/workspace-actions.ts"
import { err, ok } from "../ctx.ts"
import { body, json } from "./http-result.ts"
import type { ProductRouteContext } from "./serve-product-handlers.ts"

const bad = (message: string) => err({ code: "bad_args", message })
function docUpdateFields(payload: Record<string, unknown>) {
  return {
    ...(typeof payload.brief === "string" ? { brief: payload.brief } : {}),
    ...(typeof payload.designRules === "string" ? { designRules: payload.designRules } : {}),
    ...(typeof payload.productPrinciples === "string"
      ? { productPrinciples: payload.productPrinciples }
      : {}),
    ...(typeof payload.targetUsers === "string" ? { targetUsers: payload.targetUsers } : {}),
    ...(typeof payload.principlesMd === "string" ? { principlesMd: payload.principlesMd } : {}),
    ...(Array.isArray(payload.goals) ? { goals: payload.goals as ProductDoc["goals"] } : {}),
    ...(Array.isArray(payload.personas) ? { personas: payload.personas as ProductPersona[] } : {}),
  }
}

async function handlePostDoc(
  rc: ProductRouteContext,
  payload: Record<string, unknown>,
  ifMatch: string | undefined,
) {
  const fields = docUpdateFields(payload)
  const { defaultDesignArtifact } = payload
  return json(
    typeof defaultDesignArtifact === "string"
      ? await chooseProductDesign(rc.repoRoot, defaultDesignArtifact, ifMatch, fields)
      : await updateProductDocs(rc.repoRoot, fields, ifMatch),
  )
}

async function handlePostInit(rc: ProductRouteContext, payload: Record<string, unknown>) {
  const name =
    typeof payload.name === "string" && payload.name.trim() !== "" ? payload.name : rc.projectName
  const brief = typeof payload.brief === "string" ? payload.brief : undefined
  const defaultDesignArtifact =
    typeof payload.defaultDesignArtifact === "string" ? payload.defaultDesignArtifact : undefined
  return json(
    await initProductWithLibrary(rc.ctx, rc.repoRef, { name, brief, defaultDesignArtifact }),
  )
}

async function handlePostImport(
  rc: ProductRouteContext,
  payload: Record<string, unknown>,
  action: string,
) {
  const sourceDir = typeof payload.sourceDir === "string" ? payload.sourceDir.trim() : ""
  if (!sourceDir) return json(bad("Choose a MakeKit project folder."))
  const artifactName = typeof payload.artifactName === "string" ? payload.artifactName : undefined
  if (action === "compare")
    return json(await compareMakekitFolder(rc.repoRoot, sourceDir, { artifactName }))
  if (action === "apply") {
    if (typeof payload.revision !== "string" || !Array.isArray(payload.select))
      return json(bad("Supply the comparison revision and selected changes."))
    return json(
      await applyMakekitWithLibrary(rc.ctx, rc.repoRef, sourceDir, {
        artifactName,
        revision: payload.revision,
        select: strings(payload.select),
        useSource: strings(payload.useSource),
      }),
    )
  }
  return json(await importMakekitWithLibrary(rc.ctx, rc.repoRef, sourceDir, { artifactName }))
}

async function handlePostPrdSync(rc: ProductRouteContext, payload: Record<string, unknown>) {
  const artifact = typeof payload.artifact === "string" ? payload.artifact : undefined
  const synced = await syncPrdFromDesignArtifact(rc.repoRoot, artifact)
  return synced.ok
    ? json(ok(await enrichPrdWithTasks(rc.ctx, rc.repoRef, synced.data)))
    : json(synced)
}

async function handlePostLibrary(rc: ProductRouteContext, payload: Record<string, unknown>) {
  const input = parseProductChange(payload)
  if (
    input &&
    (input.action === "link" || input.action === "switch") &&
    !(await isMakekitInstalled(rc.ctx))
  )
    return json(err({ code: "held", message: "Open MakeKit on this machine to choose a source." }))
  return input
    ? json(await changeProduct(rc.ctx, rc.repoRef, input))
    : json(bad("Review the current product and choose a valid change."))
}

async function handlePostPreviewIdea(rc: ProductRouteContext, payload: Record<string, unknown>) {
  const { sourceDir, sourceRevision, storyId } = payload
  if (
    typeof sourceDir !== "string" ||
    typeof sourceRevision !== "string" ||
    typeof storyId !== "string"
  )
    return json(bad("Choose a story in the preview."))
  return json(await previewIdea(rc.ctx, rc.repoRef, { sourceDir, sourceRevision, storyId }))
}

async function handlePostOpenMakekit(rc: ProductRouteContext, payload: Record<string, unknown>) {
  if (await productIsLinked(rc.repoRoot)) {
    const current = await readActiveProductKnowledge(rc.ctx, rc.repoRef)
    if (!current.ok) return json(current)
    return json(
      await openInMakekit(rc.ctx, rc.repoRoot, await activeProductSource(rc.ctx, rc.repoRef)),
    )
  }
  return json(
    await openInMakekit(
      rc.ctx,
      rc.repoRoot,
      typeof payload.sourceDir === "string"
        ? payload.sourceDir
        : await activeProductSource(rc.ctx, rc.repoRef),
    ),
  )
}

export async function handleProductPost(
  rc: ProductRouteContext,
  rest: string[],
  request: Request,
): Promise<Response | null> {
  const [action, sub, extra] = rest
  const payload = ((await body(request)) ?? {}) as Record<string, unknown>
  if (
    action &&
    ["import-makekit", "compare-makekit", "apply-makekit", "open-makekit", "preview-idea"].includes(
      action,
    ) &&
    !(await isMakekitInstalled(rc.ctx))
  )
    return json(err({ code: "held", message: "Open MakeKit on this machine to use this action." }))
  const ifMatch = typeof payload.ifMatch === "string" ? payload.ifMatch : undefined
  const handlers: Record<string, () => Promise<Response>> = {
    library: () => handlePostLibrary(rc, payload),
    "preview-idea": () => handlePostPreviewIdea(rc, payload),
    init: () => handlePostInit(rc, payload),
    "import-makekit": () => handlePostImport(rc, payload, "import"),
    "compare-makekit": () => handlePostImport(rc, payload, "compare"),
    "apply-makekit": () => handlePostImport(rc, payload, "apply"),
    doc: () => handlePostDoc(rc, payload, ifMatch),
    "sync-agent": async () => json(await syncProductAgentDocs(rc.repoRoot)),
    initiatives: async () =>
      json(await saveInitiative(rc.repoRoot, payload as unknown as ProductInitiative)),
    "open-makekit": () => handlePostOpenMakekit(rc, payload),
  }
  const handler = action && Object.hasOwn(handlers, action) ? handlers[action] : undefined
  if (handler) return handler()
  if (action === "prd" && sub === "sync") return handlePostPrdSync(rc, payload)
  if (action === "stories" && sub !== undefined)
    return handlePostStory(rc, sub, extra, payload, ifMatch)
  return action === "research" && sub
    ? handlePostResearch(rc, sub, extra, payload.storyId, ifMatch)
    : null
}

async function handlePostStory(
  rc: ProductRouteContext,
  storyId: string,
  verb: string | undefined,
  payload: Record<string, unknown>,
  ifMatch: string | undefined,
): Promise<Response | null> {
  if (verb === "start-task") return json(await startBoardStory(rc.ctx, rc.repoRef, storyId))
  if (storyId && verb === "design")
    return json(await saveProductDesignLink(rc.ctx, rc.repoRef, storyId, payload))
  if (storyId && verb === "edit")
    return json(await editProductStory(rc.repoRoot, storyId, storyPatch(payload), ifMatch))
  return null
}

async function handlePostResearch(
  rc: ProductRouteContext,
  recordId: string,
  verb: string | undefined,
  storyId: unknown,
  ifMatch: string | undefined,
): Promise<Response | null> {
  if ((verb !== "link" && verb !== "unlink") || typeof storyId !== "string") return null
  return json(await updateResearchLink(rc.repoRoot, recordId, storyId, verb === "link", ifMatch))
}
