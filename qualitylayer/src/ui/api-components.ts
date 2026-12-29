// Browser HTTP client for ComponentBrowserApi (QL Component Protocol v1.0.0).
import type {
  ComponentBrowserApi,
  ComponentDescriptor,
  ComponentDraftPayload,
  ComponentRef,
  ComponentScope,
  ComponentSectionView,
  FactoryDiagnostic,
} from "../factory-contracts.ts"
import { call } from "./http.ts"

function scopeQuery(scope: ComponentScope, extra?: Record<string, string | undefined>): string {
  const params = new URLSearchParams({
    projectId: scope.projectId,
    checkoutId: scope.checkoutId,
    ...(scope.personal ? { personal: scope.personal } : {}),
  })
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined && v !== "") params.set(k, v)
    }
  }
  return params.toString()
}

/** What a validate route answers about any draft, a component's or a factory's. */
export type DraftCheck = {
  ok: true
  valid: boolean
  diagnostics: readonly FactoryDiagnostic[]
}

export const draftVerdict = ({ valid, diagnostics }: DraftCheck) => ({ valid, diagnostics })

export function createComponentBrowserApi(baseUrl = ""): ComponentBrowserApi {
  const url = (path: string) => `${baseUrl}${path}`

  return {
    list: async (scope) => {
      const r = await call<{
        ok: true
        components: ComponentDescriptor[]
        catalogDigest: string
      }>(url(`/api/components?${scopeQuery(scope)}`))
      return { components: r.components, catalogDigest: r.catalogDigest }
    },

    get: async (scope, ref: ComponentRef) => {
      const r = await call<{
        ok: true
        descriptor: ComponentDescriptor
        files: readonly string[]
        example: unknown | null
      }>(url(`/api/components/get?${scopeQuery(scope, { ref })}`))
      return { descriptor: r.descriptor, files: r.files, example: r.example }
    },

    validateDraft: async (draft: ComponentDraftPayload) => {
      const r = await call<DraftCheck & { descriptor?: ComponentDescriptor }>(
        url("/api/components/validate"),
        { method: "POST", body: JSON.stringify(draft) },
      )
      return {
        ...draftVerdict(r),
        ...(r.descriptor !== undefined ? { descriptor: r.descriptor } : {}),
      }
    },

    componentView: async (scope, ref, runId) => {
      const r = await call<{
        ok: true
        html: string
        client: string
        viewDigest: string
      }>(url(`/api/components/view?${scopeQuery(scope, { ref, runId })}`))
      return { html: r.html, client: r.client, viewDigest: r.viewDigest }
    },

    preview: async (scope, ref, data) => {
      const r = await call<
        ComponentSectionView & { ok: true; diagnostics: readonly FactoryDiagnostic[] }
      >(url("/api/components/preview"), {
        method: "POST",
        body: JSON.stringify({
          projectId: scope.projectId,
          checkoutId: scope.checkoutId,
          personal: scope.personal,
          ref,
          data,
        }),
      })
      return {
        component: r.component,
        componentDigest: r.componentDigest,
        title: r.title,
        render: r.render,
        data: r.data,
        fallbackMarkdown: r.fallbackMarkdown,
        readOnly: r.readOnly,
        diagnostics: r.diagnostics,
      }
    },
  }
}

export const componentApi: ComponentBrowserApi = createComponentBrowserApi()
