// The shape of `factories.local.json` (schema v2), and a checkout's entry read back with everything
// malformed dropped.

import type { ComponentGrant, FactoryRoleId, WorkerBindingSpec } from "../../factory-contracts.ts"

export const LOCAL_STATE_SCHEMA_VERSION = 2 as const
export type LocalAutomationToggleRecord = {
  enabledLocally: boolean
  consentedDefinitionDigest: string | null
  overlapResolution?: "keep-existing" | "transfer-to-factory"
  updatedAt: number
}

export type CheckoutLocalState = {
  epoch: number
  grants: ComponentGrant[]
  automations: Record<string, LocalAutomationToggleRecord>
  roleMaps: Partial<Record<FactoryRoleId, WorkerBindingSpec>>
  localTools: Record<string, string>
}

export type FactoriesLocalStateV2 = {
  schemaVersion: typeof LOCAL_STATE_SCHEMA_VERSION
  checkouts: Record<string, CheckoutLocalState>
}

export function emptyCheckoutState(): CheckoutLocalState {
  return {
    epoch: 0,
    grants: [],
    automations: Object.create(null) as Record<string, LocalAutomationToggleRecord>,
    roleMaps: Object.create(null) as Partial<Record<FactoryRoleId, WorkerBindingSpec>>,
    localTools: Object.create(null) as Record<string, string>,
  }
}

export function emptyFileState(): FactoriesLocalStateV2 {
  return {
    schemaVersion: LOCAL_STATE_SCHEMA_VERSION,
    checkouts: Object.create(null) as Record<string, CheckoutLocalState>,
  }
}

/** The entries of a stored map that hold an object; none when it is not a map at all. */
function objectEntries<T extends object>(map: Record<string, T> | undefined): [string, T][] {
  if (!map || typeof map !== "object") return []
  return Object.entries(map).filter(([, value]) => value && typeof value === "object")
}

function isGrant(value: ComponentGrant | null): value is ComponentGrant {
  if (!value || typeof value !== "object") return false
  const named = [value.kind, value.id, value.digest].every((text) => typeof text === "string")
  return named && typeof value.grantedAt === "number"
}

function sanitizeAutomation(raw: LocalAutomationToggleRecord): LocalAutomationToggleRecord {
  const { overlapResolution, consentedDefinitionDigest, updatedAt } = raw
  const known = overlapResolution === "keep-existing" || overlapResolution === "transfer-to-factory"
  return {
    enabledLocally: raw.enabledLocally,
    consentedDefinitionDigest:
      typeof consentedDefinitionDigest === "string" ? consentedDefinitionDigest : null,
    ...(known ? { overlapResolution } : {}),
    updatedAt: typeof updatedAt === "number" ? updatedAt : 0,
  }
}

export function sanitizeCheckout(raw: unknown): CheckoutLocalState {
  const out = emptyCheckoutState()
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out
  const obj = raw as Partial<CheckoutLocalState>
  if (Number.isSafeInteger(obj.epoch)) out.epoch = Math.max(0, obj.epoch as number)
  if (Array.isArray(obj.grants)) out.grants = obj.grants.filter(isGrant)
  for (const [key, record] of objectEntries(obj.automations)) {
    if (typeof record.enabledLocally === "boolean")
      out.automations[key] = sanitizeAutomation(record)
  }
  for (const [role, binding] of objectEntries(obj.roleMaps)) {
    if (typeof binding.agent === "string") out.roleMaps[role as FactoryRoleId] = binding
  }
  if (obj.localTools && typeof obj.localTools === "object") {
    for (const [name, tool] of Object.entries(obj.localTools)) {
      if (typeof tool === "string") out.localTools[name] = tool
    }
  }
  return out
}
