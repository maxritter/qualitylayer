// Browser HTTP client for FactoryBrowserApi (OFS v0.2.0 + x-qualitylayer profile 1).
// Mirrors WS2 `server/factory-*.ts` routes and handles HTTP 409 draft conflicts cleanly.
import type {
  FactoryBrowserApi,
  FactoryDiscoveryEntry,
  FactoryDraftPayload,
  FactoryDraftSaved,
  FactoryDraftState,
  FactoryGitVisibility,
  FactoryRef,
  FactoryRunRow,
  FactorySpec,
  FactoryTeammateReadiness,
  LocalAutomationRuntimeState,
  MigrationStatusView,
  RunNowResult,
  SharedPageView,
} from "../factory-contracts.ts"
import { createComponentBrowserApi, type DraftCheck, draftVerdict } from "./api-components.ts"
import { ApiError, call } from "./http.ts"

function refQuery(ref: FactoryRef, extra?: Record<string, string | undefined>): string {
  const params = new URLSearchParams({
    projectId: ref.projectId,
    checkoutId: ref.checkoutId,
    factoryId: ref.factoryId,
  })
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined && v !== "") params.set(k, v)
    }
  }
  return params.toString()
}

type CommitSuccess = {
  ok: true
  saved: true
  treeDigest: string
  spec: FactorySpec
  gitVisibility: FactoryGitVisibility
}

type CommitConflict = {
  conflict: true
  conflicts: ReadonlyArray<{ relPath: string; diskDigest: string; diskContent: string }>
}

/** What a commit answered: saved, or the files that changed on disk meanwhile; it throws a refusal. */
async function commitAnswer(response: Response): ReturnType<FactoryBrowserApi["commitDraft"]> {
  const text = await response.text()
  let payload: Record<string, unknown> = {}
  try {
    payload = JSON.parse(text) as Record<string, unknown>
  } catch {
    payload = { ok: false, error: { code: "http", message: text || response.statusText } }
  }
  if (response.status === 409 && payload.conflict === true && Array.isArray(payload.conflicts)) {
    return {
      conflict: true,
      conflicts: payload.conflicts as CommitConflict["conflicts"],
    }
  }
  if (!response.ok || payload.ok !== true) {
    const error = (payload.error ?? {}) as { code?: string; message?: string; url?: string }
    throw new ApiError(
      error.message ?? "Could not save factory draft. Try again.",
      response.status,
      error.code ?? "http",
      error.url,
      payload.diagnostics,
    )
  }
  const ok = payload as unknown as CommitSuccess
  return {
    saved: true,
    treeDigest: ok.treeDigest,
    spec: ok.spec,
    gitVisibility: ok.gitVisibility,
  }
}

/** What writing a shared page answered: saved, or the page as it is on disk; it throws a refusal. */
async function pageAnswer(response: Response): ReturnType<FactoryBrowserApi["writeSharedPage"]> {
  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean
    page?: SharedPageView
    error?: { code?: string; message?: string }
  }
  if (response.status === 409 && payload.page) return { conflict: true, page: payload.page }
  if (!response.ok || payload.ok !== true)
    throw new ApiError(
      payload.error?.message ?? "Could not save the page. Try again.",
      response.status,
      payload.error?.code ?? "http",
    )
  return { saved: true }
}

export function createFactoryBrowserApi(baseUrl = ""): FactoryBrowserApi {
  const url = (path: string) => `${baseUrl}${path}`
  const components = createComponentBrowserApi(baseUrl)

  return {
    list: async (projectId, checkoutId) => {
      const params = new URLSearchParams({ projectId })
      if (checkoutId) params.set("checkoutId", checkoutId)
      const r = await call<{
        ok: true
        checkoutId: string
        factories: FactoryDiscoveryEntry[]
        defaultFactory: string
      }>(url(`/api/factories?${params}`))
      return {
        checkoutId: r.checkoutId,
        factories: r.factories,
        defaultFactory: r.defaultFactory,
      }
    },

    get: async (ref) => {
      const r = await call<{
        ok: true
        spec: FactorySpec
        readiness: FactoryTeammateReadiness
        treeDigest: string
        overlayRevision?: string
      }>(url(`/api/factories/get?${refQuery(ref)}`))
      return {
        spec: r.spec,
        readiness: r.readiness,
        treeDigest: r.treeDigest,
        ...(r.overlayRevision !== undefined ? { overlayRevision: r.overlayRevision } : {}),
      }
    },

    validateDraft: async (draft: FactoryDraftPayload) => {
      const r = await call<DraftCheck & { spec?: FactorySpec }>(url("/api/factories/validate"), {
        method: "POST",
        body: JSON.stringify(draft),
      })
      return {
        ...draftVerdict(r),
        ...(r.spec !== undefined ? { spec: r.spec } : {}),
      }
    },

    readiness: async (ref) => {
      const r = await call<{ ok: true; readiness: FactoryTeammateReadiness }>(
        url(`/api/factories/readiness?${refQuery(ref)}`),
      )
      return r.readiness
    },

    readFile: async (ref, relPath) => {
      const r = await call<{
        ok: true
        content: string
        digest: string
        files: readonly string[]
      }>(url(`/api/factories/file?${refQuery(ref, { relPath })}`))
      return { content: r.content, digest: r.digest, files: r.files }
    },

    // Uses fetch directly so HTTP 409 returns structured conflict payloads instead of throwing.
    commitDraft: async (draft: FactoryDraftPayload) => {
      const response = await fetch(url("/api/factories/commit"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(draft),
      })
      return commitAnswer(response)
    },

    applyGitignorePatch: async (ref, expectedGitignoreDigest) => {
      const r = await call<{ ok: true; applied: true; gitVisibility: FactoryGitVisibility }>(
        url("/api/factories/gitignore"),
        {
          method: "POST",
          body: JSON.stringify({
            projectId: ref.projectId,
            checkoutId: ref.checkoutId,
            factoryId: ref.factoryId,
            expectedGitignoreDigest,
          }),
        },
      )
      return { applied: true, gitVisibility: r.gitVisibility }
    },

    saveStandardOverlay: async (input) => {
      const r = await call<{ ok: true; saved: true; revision: string; spec: FactorySpec }>(
        url("/api/factories/standard-overlay"),
        {
          method: "PUT",
          body: JSON.stringify(input),
        },
      )
      return { saved: true, revision: r.revision, spec: r.spec }
    },

    resetStandardOverlay: async () => {
      const r = await call<{ ok: true; revision: string; spec: FactorySpec }>(
        url("/api/factories/standard-overlay"),
        { method: "DELETE" },
      )
      return { revision: r.revision, spec: r.spec }
    },

    sharedPages: async (scope) => {
      const params = new URLSearchParams(scope)
      const r = await call<{ ok: true; pages: readonly SharedPageView[] }>(
        url(`/api/factories/pages?${params}`),
      )
      return r.pages
    },

    // As a factory draft: HTTP 409 answers with the page as it is on disk.
    writeSharedPage: async (scope, write) => {
      const response = await fetch(url("/api/factories/pages"), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...scope, ...write }),
      })
      return pageAnswer(response)
    },

    copyOrEjectToProject: async (ref, targetName, mode, overwrite) => {
      const r = await call<{
        ok: true
        factoryId: string
        files: readonly string[]
        gitVisibility: FactoryGitVisibility
      }>(url("/api/factories/copy-or-eject"), {
        method: "POST",
        body: JSON.stringify({
          projectId: ref.projectId,
          checkoutId: ref.checkoutId,
          factoryId: ref.factoryId,
          targetName,
          mode,
          ...(overwrite ? { overwrite: true } : {}),
        }),
      })
      return {
        factoryId: r.factoryId,
        files: r.files,
        gitVisibility: r.gitVisibility,
      }
    },

    components,

    runs: async (ref) => {
      const r = await call<{
        ok: true
        runs: readonly FactoryRunRow[]
      }>(url(`/api/factories/runs?${refQuery(ref)}`))
      return { runs: r.runs }
    },

    automations: async (ref) => {
      const r = await call<{ ok: true; items: readonly LocalAutomationRuntimeState[] }>(
        url(`/api/factories/automations?${refQuery(ref)}`),
      )
      return { items: r.items }
    },

    setAutomationEnabled: async (ref, automationId, enabled, definitionDigest) => {
      const r = await call<{ ok: true; item: LocalAutomationRuntimeState }>(
        url("/api/factories/automations/enabled"),
        {
          method: "PUT",
          body: JSON.stringify({
            projectId: ref.projectId,
            checkoutId: ref.checkoutId,
            factoryId: ref.factoryId,
            automationId,
            enabled,
            definitionDigest,
          }),
        },
      )
      return r.item
    },

    runAutomation: async (ref, automationId, definitionDigest) => {
      const { result, item } = await call<{
        ok: true
        result: RunNowResult
        item: LocalAutomationRuntimeState
      }>(url("/api/factories/automations/run"), {
        method: "POST",
        body: JSON.stringify({
          projectId: ref.projectId,
          checkoutId: ref.checkoutId,
          factoryId: ref.factoryId,
          automationId,
          definitionDigest,
        }),
      })
      return { result, item }
    },

    testTrigger: async (ref, automationId, sampleEvent) => {
      const r = await call<{
        ok: true
        matched: boolean
        targetStage: string | null
        path: readonly string[]
        wouldDispatch: boolean
        summary: string
      }>(url("/api/factories/automations/test"), {
        method: "POST",
        body: JSON.stringify({
          projectId: ref.projectId,
          checkoutId: ref.checkoutId,
          factoryId: ref.factoryId,
          automationId,
          ...(sampleEvent !== undefined ? { sampleEvent } : {}),
        }),
      })
      return {
        matched: r.matched,
        targetStage: r.targetStage,
        path: r.path,
        wouldDispatch: r.wouldDispatch,
        summary: r.summary,
      }
    },

    migrationStatus: async () => {
      const r = await call<{ ok: true; migration: MigrationStatusView }>(
        url("/api/factories/migration"),
      )
      return r.migration
    },

    dismissMigrationBanner: async () => {
      await call<{ ok: true; dismissed: true }>(url("/api/factories/migration/dismiss"), {
        method: "POST",
        body: "{}",
      })
      return { dismissed: true }
    },

    retryMigration: async () => {
      const r = await call<{ ok: true; migration: MigrationStatusView }>(
        url("/api/factories/migration/retry"),
        { method: "POST", body: "{}" },
      )
      return r.migration
    },
  }
}

/** Standard defaults for one scope, as `GET|PUT|DELETE /api/factories/standard-overlay` answers. */
export type StandardDefaultsState = {
  scope: "personal" | "project"
  /** This scope's own overrides. */
  parameters: Readonly<Record<string, string | boolean | number>>
  personal: Readonly<Record<string, string | boolean | number>>
  project: Readonly<Record<string, string | boolean | number>>
  /** Parameter ID → value Standard ships with. */
  builtin: Readonly<Record<string, string | boolean | number>>
  /** Effective Standard for the scope; parameter defaults are the values new tasks use. */
  spec: FactorySpec
  /** Revision a write in this scope sends as `expectedRevision`. */
  revision: string
  overlayRevision: string
}

export type StandardDefaultsTarget = {
  scope: "personal" | "project"
  projectId?: string
  checkoutId?: string
}

/** The Standard defaults route, separate from the frozen `FactoryBrowserApi` contract. */
export type StandardDefaultsApi = {
  read(target: StandardDefaultsTarget): Promise<StandardDefaultsState>
  /** Patch: `null` removes a key from this scope. A stale revision rejects with status 409. */
  write(
    target: StandardDefaultsTarget,
    parameters: Readonly<Record<string, string | boolean | number | null>>,
    expectedRevision: string,
  ): Promise<StandardDefaultsState>
  reset(target: StandardDefaultsTarget, expectedRevision?: string): Promise<StandardDefaultsState>
}

function targetQuery(target: StandardDefaultsTarget): string {
  const params = new URLSearchParams({ scope: target.scope })
  if (target.scope === "project" && target.projectId) params.set("projectId", target.projectId)
  if (target.scope === "project" && target.checkoutId) params.set("checkoutId", target.checkoutId)
  return params.toString()
}

function targetBody(target: StandardDefaultsTarget): Record<string, string> {
  return {
    scope: target.scope,
    ...(target.scope === "project" && target.projectId ? { projectId: target.projectId } : {}),
    ...(target.scope === "project" && target.checkoutId ? { checkoutId: target.checkoutId } : {}),
  }
}

export function createStandardDefaultsApi(baseUrl = ""): StandardDefaultsApi {
  const path = `${baseUrl}/api/factories/standard-overlay`
  return {
    read: (target) => call<StandardDefaultsState>(`${path}?${targetQuery(target)}`),
    write: (target, parameters, expectedRevision) =>
      call<StandardDefaultsState>(path, {
        method: "PUT",
        body: JSON.stringify({ ...targetBody(target), parameters, expectedRevision }),
      }),
    reset: (target, expectedRevision) =>
      call<StandardDefaultsState>(path, {
        method: "DELETE",
        body: JSON.stringify({
          ...targetBody(target),
          ...(expectedRevision ? { expectedRevision } : {}),
        }),
      }),
  }
}

/** The draft an agent changes when the person asks, separate from the frozen `FactoryBrowserApi`. */
export type FactoryDraftApi = {
  read(ref: FactoryRef): Promise<FactoryDraftState | null>
  /** Begins the draft from the person's own unsaved factory.yaml, edited over `digest`. */
  begin(ref: FactoryRef, yaml: string, digest: string | null): Promise<void>
  /** The draft stands on the repository's files as they are now; its agent brings them together. */
  merge(ref: FactoryRef): Promise<void>
  /** `over` writes the draft although the repository's files moved on. */
  save(ref: FactoryRef, over?: boolean): Promise<FactoryDraftSaved>
  discard(ref: FactoryRef): Promise<void>
}

export function createFactoryDraftApi(baseUrl = ""): FactoryDraftApi {
  const path = `${baseUrl}/api/factories/draft`
  const post = <T>(action: string, body: Record<string, unknown>) =>
    call<T>(`${path}${action}`, { method: "POST", body: JSON.stringify(body) })
  return {
    read: async (ref) =>
      (await call<{ draft: FactoryDraftState | null }>(`${path}?${refQuery(ref)}`)).draft,
    begin: async (ref, yaml, digest) => {
      await post("", { ref, yaml, digest })
    },
    merge: async (ref) => {
      await post("/merge", { ref })
    },
    save: async (ref, over = false) =>
      (await post<{ result: FactoryDraftSaved }>("/save", { ref, over })).result,
    discard: async (ref) => {
      await post("/discard", { ref })
    },
  }
}

export const factoryDraftApi: FactoryDraftApi = createFactoryDraftApi()
export const factoryApi: FactoryBrowserApi = createFactoryBrowserApi()
export const standardDefaultsApi: StandardDefaultsApi = createStandardDefaultsApi()
