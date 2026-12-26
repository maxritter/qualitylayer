// The factories the App reads by direct request in the demo (`fetch.ts`): the listings, one factory, one of its files,
// and Standard's defaults. The demo's own factories answer (`factory-api.ts`).

import type { StandardDefaultsTarget } from "../api-factories.ts"
import { ApiError } from "../http.ts"
import { json } from "./fetch-json.ts"
import { refusalWords } from "./refusal.ts"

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

/** What the demo's factories refuse (`factory-api.ts`), by the code they refuse it with. */
const REFUSED = new Map(
  [
    { status: 400, error: { code: "bad_args", message: "Choose a value this setting offers." } },
    { status: 404, error: { code: "not_found", message: "This is not in the demo." } },
    {
      status: 409,
      error: { code: "conflict", message: "Reload Standard defaults before saving." },
    },
  ].map((refused) => [refused.error.code, refused]),
)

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
    const known = reason instanceof ApiError ? REFUSED.get(reason.code) : undefined
    return known
      ? json({ ok: false, error: known.error }, known.status)
      : json({ ok: false, error: { code: "error", message: refusalWords(reason) } }, 500)
  }
}
