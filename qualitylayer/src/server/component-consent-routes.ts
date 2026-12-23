// `/api/components/consent/*`: challenge-backed human consent (prepare, confirm, revoke). Every step
// strictly requires a `keyPaired` human browser/App session; key-only callers cannot consent.

import { humanConsentAuthority } from "../core/factory-runtime/component-consent.ts"
import type { ComponentCapability, ComponentGrant, ComponentScope } from "../factory-contracts.ts"
import type { ComponentRouteDeps } from "./component-routes.ts"
import { errJson, okJson, resolveCheckout } from "./factory-helpers.ts"
import { body } from "./http-result.ts"

const VALID_GRANT_KINDS = new Set<ComponentGrant["kind"]>([
  "command-set",
  "automation",
  "tool-map",
  "component",
])
const VALID_CAPABILITIES = new Set<ComponentCapability>(["commands", "view", "prompt"])

function consentErrorStatus(
  code: "conflict" | "forbidden" | "invalid_challenge" | "expired",
): number {
  if (code === "conflict") return 409
  if (code === "forbidden") return 403
  if (code === "expired") return 410
  return 400
}

async function resolveConsentScope(
  deps: ComponentRouteDeps,
  raw: Record<string, unknown>,
): Promise<{ scope: ComponentScope; digest: string; expectedEpoch: number } | Response> {
  const projectId = typeof raw.projectId === "string" ? raw.projectId : ""
  const checkoutId = typeof raw.checkoutId === "string" ? raw.checkoutId : ""
  const digest = typeof raw.digest === "string" ? raw.digest : ""
  const expectedEpoch = typeof raw.expectedEpoch === "number" ? raw.expectedEpoch : -1
  if (!projectId || !digest || expectedEpoch < 0) {
    return errJson(400, "bad_args", "projectId, digest, and expectedEpoch are required.")
  }
  const checkout = await resolveCheckout(deps.ctx, projectId, checkoutId)
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  return {
    scope: { projectId: checkout.projectId, checkoutId: checkout.checkoutId },
    digest,
    expectedEpoch,
  }
}

export async function handleConsentPrepare(
  deps: ComponentRouteDeps,
  request: Request,
): Promise<Response> {
  const raw = await body(request)
  const kind = raw.kind as ComponentGrant["kind"]
  const id = typeof raw.id === "string" ? raw.id : ""
  if (!VALID_GRANT_KINDS.has(kind) || !id) {
    return errJson(400, "bad_args", "kind and id are required.")
  }
  const resolved = await resolveConsentScope(deps, raw)
  if (resolved instanceof Response) return resolved
  const capabilities = Array.isArray(raw.capabilities)
    ? raw.capabilities.filter(
        (c): c is ComponentCapability =>
          typeof c === "string" && VALID_CAPABILITIES.has(c as ComponentCapability),
      )
    : undefined
  const authority = deps.consent ?? humanConsentAuthority
  const res = await authority.prepare(deps.ctx, deps.humanSessionId, resolved.scope, {
    kind,
    id,
    digest: resolved.digest,
    capabilities,
    expectedEpoch: resolved.expectedEpoch,
  })
  if (!res.ok) {
    return errJson(consentErrorStatus(res.code), res.code, res.message, {
      ...(res.currentEpoch !== undefined ? { currentEpoch: res.currentEpoch } : {}),
    })
  }
  return okJson(res.data)
}

export async function handleConsentConfirm(
  deps: ComponentRouteDeps,
  request: Request,
): Promise<Response> {
  const raw = await body(request)
  const challenge = typeof raw.challenge === "string" ? raw.challenge : ""
  if (!challenge) return errJson(400, "bad_args", "challenge is required.")
  const resolved = await resolveConsentScope(deps, raw)
  if (resolved instanceof Response) return resolved
  const authority = deps.consent ?? humanConsentAuthority
  const res = await authority.confirm(deps.ctx, deps.humanSessionId, resolved.scope, {
    challenge,
    digest: resolved.digest,
    expectedEpoch: resolved.expectedEpoch,
  })
  if (!res.ok) {
    return errJson(consentErrorStatus(res.code), res.code, res.message, {
      ...(res.currentEpoch !== undefined ? { currentEpoch: res.currentEpoch } : {}),
    })
  }
  deps.onMutated?.()
  return okJson(res.data)
}

export async function handleConsentRevoke(
  deps: ComponentRouteDeps,
  request: Request,
): Promise<Response> {
  const raw = await body(request)
  const kind = raw.kind as ComponentGrant["kind"]
  const id = typeof raw.id === "string" ? raw.id : ""
  if (!VALID_GRANT_KINDS.has(kind) || !id) {
    return errJson(400, "bad_args", "kind and id are required.")
  }
  const resolved = await resolveConsentScope(deps, raw)
  if (resolved instanceof Response) return resolved
  const authority = deps.consent ?? humanConsentAuthority
  const res = await authority.revoke(deps.ctx, deps.humanSessionId, resolved.scope, {
    kind,
    id,
    digest: resolved.digest,
    expectedEpoch: resolved.expectedEpoch,
  })
  if (!res.ok) {
    return errJson(consentErrorStatus(res.code), res.code, res.message, {
      ...(res.currentEpoch !== undefined ? { currentEpoch: res.currentEpoch } : {}),
    })
  }
  deps.onMutated?.()
  return okJson(res.data)
}
