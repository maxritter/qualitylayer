// The factories the App reads by direct request in the demo (`fetch.ts`): the listings, one factory, one of its files,
// and Standard's defaults. The demo's own factories answer (`factory-api.ts`).

import type { StandardDefaultsTarget } from "../api-factories.ts"
import { json } from "./fetch-json.ts"

type FactoryRequest = {
  url: URL
  method: string
  body: Record<string, unknown>
  param: (name: string) => string
  ref: { projectId: string; checkoutId: string; factoryId: string }
}

/** Standard's defaults for one scope: read, saved or reset. */
async function demoOverlayAnswer({ method, body, param, ref }: FactoryRequest) {
  const { demoStandardDefaultsApi } = await import("./factory-api.ts")
  const scope = param("scope") || (ref.projectId ? "project" : "personal")
  if (scope !== "personal" && scope !== "project")
    return json({ ok: false, error: { message: "Choose personal or project defaults." } }, 400)
  const target: StandardDefaultsTarget =
    scope === "project"
      ? { scope, projectId: ref.projectId, checkoutId: ref.checkoutId }
      : { scope }
  const expected = param("expectedRevision")
  if (method === "GET") return json({ ok: true, ...(await demoStandardDefaultsApi.read(target)) })
  if (method === "PUT") {
    const parameters = (body.parameters ?? {}) as Record<string, string | boolean | number>
    const saved = await demoStandardDefaultsApi.write(target, parameters, expected)
    return json({ ok: true, ...saved, saved: true })
  }
  return method === "DELETE"
    ? json({ ok: true, ...(await demoStandardDefaultsApi.reset(target, expected)), saved: true })
    : null
}

/** The factory listings, one factory and one of its files. */
async function demoFactoryRead({ url, method, param, ref }: FactoryRequest) {
  const { demoFactoryApi } = await import("./factory-api.ts")
  if (method !== "GET") return null
  if (url.pathname === "/api/factories") {
    const scope = url.searchParams.get("scope") ?? (ref.projectId || "all")
    return json({ ok: true, ...(await demoFactoryApi.list(scope, ref.checkoutId || undefined)) })
  }
  if (url.pathname === "/api/factories/get")
    return json({ ok: true, ...(await demoFactoryApi.get(ref)) })
  return url.pathname === "/api/factories/file"
    ? json({ ok: true, ...(await demoFactoryApi.readFile(ref, param("relPath"))) })
    : null
}

/** `/api/factories*`: listings by scope, a factory and its files, and Standard's defaults. */
export async function demoFactoryAnswer(
  url: URL,
  method: string,
  body: Record<string, unknown>,
): Promise<Response | null> {
  const param = (name: string) => String(body[name] ?? url.searchParams.get(name) ?? "")
  const ref = {
    projectId: param("projectId"),
    checkoutId: param("checkoutId"),
    factoryId: param("factoryId"),
  }
  const request = { url, method, body, param, ref }
  try {
    return url.pathname === "/api/factories/standard-overlay"
      ? await demoOverlayAnswer(request)
      : await demoFactoryRead(request)
  } catch (reason) {
    const status = (reason as { status?: number }).status ?? 500
    const code = (reason as { code?: string }).code ?? "error"
    const message = reason instanceof Error ? reason.message : String(reason)
    return json({ ok: false, error: { code, message } }, status)
  }
}
