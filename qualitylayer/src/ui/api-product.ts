import type { ProductDesignLink } from "../core/product/design-links.ts"
import type { ProductKnowledgeSource } from "../core/product/knowledge.ts"
import type {
  MakekitPreview,
  MakekitRecent,
  PreviewIdea,
  ProductChange,
  ProductLibraryStatus,
} from "../core/product/library-types.ts"
// Typed frontend HTTP client for `/api/projects/:id/product/*` and `/api/projects/:id/artifacts/:name/design/*`.

import type { DesignCheckReport } from "../core/design/checks.ts"
import type { DesignFlow, DesignModel, DesignOp } from "../core/design/schema.ts"
import type { MakekitComparison, MakekitImportResult } from "../core/product/import-makekit.ts"
import type {
  AgentDocManifest,
  PrdDocument,
  ProductDoc,
  ProductInitiative,
  ProductPersona,
  ProductPrinciple,
  ProductResearchEntry,
} from "../core/product/schema.ts"
import type { StoryPatch } from "../core/product/workspace-actions.ts"
import { artifactApi } from "./api-artifacts.ts"
import { call } from "./http.ts"

const enc = encodeURIComponent

export type ProductWorkspaceResponse =
  | { initialized: false; projectId: string; projectName: string }
  | {
      initialized: true
      contextId?: string
      projectId: string
      projectName: string
      revision: string
      linkedSource?: ProductKnowledgeSource
      designLinks?: Record<string, ProductDesignLink>
      flows?: Record<string, DesignFlow>
      product: ProductDoc
      principles: ProductPrinciple[]
      principlesMd: string
      initiatives: ProductInitiative[]
      research?: ProductResearchEntry[]
      researchLinks?: Record<string, string[]>
      prd: PrdDocument
      screenNames?: Record<string, string>
      agentDocs: {
        stale: boolean
        manifest: AgentDocManifest | null
        brief: string
        principles: string
        designRules: string
        personas: string
      }
    }

export type StartStoryTaskResponse = {
  already: boolean
  task: string
  id: string
  title: string
  stage: string
  from: string
}

export type DesignInspectResponse = {
  dir: string
  revision: string
  model: DesignModel
}

export type ProductDesignClient = {
  productLibrary?(projectId: string): Promise<ProductLibraryStatus>
  changeProduct?(projectId: string, input: ProductChange): Promise<ProductLibraryStatus>
  recentMakekit?(): Promise<MakekitRecent[]>
  previewMakekit?(sourceDir: string): Promise<MakekitPreview>
  previewIdea?(projectId: string, input: PreviewIdea): Promise<{ id: string }>
  openMakekitSource?(sourceDir: string): Promise<{ opened: boolean; reason?: string }>
  chooseMakekitFolder?(): Promise<{ path?: string }>
  getProduct(projectId: string, signal?: AbortSignal): Promise<ProductWorkspaceResponse>
  watchProductSource?(projectId: string, onChange: () => void): () => void
  listDesigns?(projectId: string): Promise<{ name: string; title: string }[]>
  linkStoryDesign?(
    projectId: string,
    storyId: string,
    input: {
      contextId?: string
      sourceRevision: string
      artifact: string
      screenId: string
      previous?: ProductDesignLink
    },
  ): Promise<ProductDesignLink>
  getLinkedDesign?(
    projectId: string,
    identity: string,
    revision: string,
    signal?: AbortSignal,
  ): Promise<{ name: string; revision: string; model: DesignModel }>
  initProduct(
    projectId: string,
    input: { name?: string; brief?: string; defaultDesignArtifact?: string },
  ): Promise<unknown>
  importMakekit(
    projectId: string,
    input: { sourceDir: string; artifactName?: string },
  ): Promise<{ artifact: string; screens: number; flows: number; stories: number }>
  compareMakekit?(projectId: string, input: { sourceDir: string }): Promise<MakekitComparison>
  applyMakekit?(
    projectId: string,
    input: { sourceDir: string; revision: string; select: string[]; useSource: string[] },
  ): Promise<MakekitImportResult>
  editStory?(
    projectId: string,
    storyId: string,
    patch: StoryPatch & { ifMatch: string },
  ): Promise<unknown>
  linkResearch?(
    projectId: string,
    id: string,
    link: boolean,
    input: { storyId: string; ifMatch: string },
  ): Promise<unknown>
  updateProductDoc(
    projectId: string,
    patch: {
      brief?: string
      designRules?: string
      productPrinciples?: string
      targetUsers?: string
      principlesMd?: string
      goals?: ProductDoc["goals"]
      personas?: ProductPersona[]
      defaultDesignArtifact?: string
      ifMatch?: string
    },
  ): Promise<unknown>
  syncAgentDocs(projectId: string): Promise<unknown>
  syncPrd(projectId: string, artifact?: string): Promise<PrdDocument>
  checkProduct(projectId: string): Promise<DesignCheckReport & { autoSyncedAgentDocs?: boolean }>
  startStoryTask(projectId: string, storyId: string): Promise<StartStoryTaskResponse>
  openInMakekit?(
    projectId: string,
    sourceDir?: string,
  ): Promise<{ opened: boolean; path?: string; reason?: string }>
  getDesign(projectId: string, name: string): Promise<DesignInspectResponse>
  applyDesignOps(
    projectId: string,
    name: string,
    ops: readonly DesignOp[],
    ifMatch?: string,
  ): Promise<DesignInspectResponse>
  checkDesign(projectId: string, name: string): Promise<DesignCheckReport & { revision: string }>
  exportDesignHtml(
    projectId: string,
    name: string,
  ): Promise<{ artifact: string; html: string; bytes: number }>
}

export function createProductDesignClient(): ProductDesignClient {
  const pBase = (projectId: string) => `/api/projects/${enc(projectId)}/product`
  const dBase = (projectId: string, name: string) =>
    `/api/projects/${enc(projectId)}/artifacts/${enc(name)}/design`
  return {
    productLibrary: (id) => call(`${pBase(id)}/library`),
    changeProduct: (id, input) =>
      call(`${pBase(id)}/library`, { method: "POST", body: JSON.stringify(input) }),
    recentMakekit: async () =>
      (await call<{ folders: MakekitRecent[] }>("/api/makekit/recent")).folders,
    previewMakekit: (sourceDir) =>
      call("/api/makekit/preview", { method: "POST", body: JSON.stringify({ sourceDir }) }),
    previewIdea: (id, input) =>
      call(`${pBase(id)}/preview-idea`, { method: "POST", body: JSON.stringify(input) }),
    openMakekitSource: (sourceDir) =>
      call("/api/makekit/open", { method: "POST", body: JSON.stringify({ sourceDir }) }),
    chooseMakekitFolder: async () =>
      (
        await call<{ folder?: { path: string } }>("/api/projects/folders/pick", {
          method: "POST",
          body: "{}",
        })
      ).folder ?? {},
    getProduct: (projectId, signal) => call<ProductWorkspaceResponse>(pBase(projectId), { signal }),
    watchProductSource: (projectId, onChange) => {
      const events = new EventSource(`${pBase(projectId)}/source-events`)
      events.addEventListener("source", onChange)
      events.addEventListener("open", onChange)
      return () => events.close()
    },
    listDesigns: async (projectId) => {
      const library = await artifactApi.artifactsOverview(false)
      return (library.projects.find(({ id }) => id === projectId)?.lasting ?? []).flatMap(
        (artifact) =>
          !("broken" in artifact) &&
          artifact.kind === "design" &&
          !artifact.archivedAt &&
          !artifact.deletedAt
            ? [{ name: artifact.name, title: artifact.title }]
            : [],
      )
    },
    linkStoryDesign: (projectId, storyId, input) =>
      call(`${pBase(projectId)}/stories/${enc(storyId)}/design`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    getLinkedDesign: (projectId, identity, revision, signal) =>
      call(`${pBase(projectId)}/linked-design/${enc(identity)}/${enc(revision)}`, { signal }),
    initProduct: (projectId, input) =>
      call(`${pBase(projectId)}/init`, { method: "POST", body: JSON.stringify(input) }),
    importMakekit: (projectId, input) =>
      call(`${pBase(projectId)}/import-makekit`, { method: "POST", body: JSON.stringify(input) }),
    compareMakekit: (projectId, input) =>
      call(`${pBase(projectId)}/compare-makekit`, { method: "POST", body: JSON.stringify(input) }),
    applyMakekit: (projectId, input) =>
      call(`${pBase(projectId)}/apply-makekit`, { method: "POST", body: JSON.stringify(input) }),
    editStory: (projectId, storyId, patch) =>
      call(`${pBase(projectId)}/stories/${enc(storyId)}/edit`, {
        method: "POST",
        body: JSON.stringify(patch),
      }),
    linkResearch: (projectId, id, link, input) =>
      call(`${pBase(projectId)}/research/${enc(id)}/${link ? "link" : "unlink"}`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
    updateProductDoc: (projectId, patch) =>
      call(`${pBase(projectId)}/doc`, { method: "POST", body: JSON.stringify(patch) }),
    syncAgentDocs: (projectId) =>
      call(`${pBase(projectId)}/sync-agent`, { method: "POST", body: "{}" }),
    syncPrd: (projectId, artifact) =>
      call<PrdDocument>(`${pBase(projectId)}/prd/sync`, {
        method: "POST",
        body: JSON.stringify(artifact ? { artifact } : {}),
      }),
    checkProduct: (projectId) => call(`${pBase(projectId)}/check`),
    startStoryTask: (projectId, storyId) =>
      call<StartStoryTaskResponse>(`${pBase(projectId)}/stories/${enc(storyId)}/start-task`, {
        method: "POST",
        body: "{}",
      }),
    openInMakekit: (projectId, sourceDir) =>
      call<{ opened: boolean; path?: string; reason?: string }>(
        `${pBase(projectId)}/open-makekit`,
        {
          method: "POST",
          body: JSON.stringify({ sourceDir }),
        },
      ),
    getDesign: (projectId, name) => call<DesignInspectResponse>(dBase(projectId, name)),
    applyDesignOps: (projectId, name, ops, ifMatch) =>
      call<DesignInspectResponse>(`${dBase(projectId, name)}/apply`, {
        method: "POST",
        body: JSON.stringify({ ops, ...(ifMatch ? { ifMatch } : {}) }),
      }),
    checkDesign: (projectId, name) => call(`${dBase(projectId, name)}/check`),
    exportDesignHtml: (projectId, name) => call(`${dBase(projectId, name)}/export`),
  }
}

export const defaultProductDesignClient = createProductDesignClient()
