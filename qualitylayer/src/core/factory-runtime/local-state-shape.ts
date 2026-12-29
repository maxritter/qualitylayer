// The shape of `factories.local.json` (schema v2), and a checkout's entry read back with everything
// malformed or no longer kept (the component permissions of 16.0) dropped.

import type { FactoryRoleId, WorkerBindingSpec } from "../../factory-contracts.ts"

export const LOCAL_STATE_SCHEMA_VERSION = 2 as const
/** The copy of the repository a round's commands run in, as it stood at the person's yes (round-frozen.ts). */
export type FrozenCopy = {
  id: string
  /** Its own commit, which holds what was not committed too. */
  commit: string
  /** The checkout's commit then; none in a repository without one. */
  head: string | null
  /** Whether files were changed beyond that commit. */
  edited: boolean
  at: number
}

export type LocalAutomationToggleRecord = {
  enabledLocally: boolean
  consentedDefinitionDigest: string | null
  /** For a background factory: where its commands run. */
  frozen?: FrozenCopy
  overlapResolution?: "keep-existing" | "transfer-to-factory"
  /**
   * What a round would do was shown then; only the person's words from after it switch it on. Shown to
   * an agent alone (`byAgent`), it was not shown to a person at a terminal.
   */
  shown?: { digest: string; at: number; byAgent: boolean }
  updatedAt: number
}

export type CheckoutLocalState = {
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

function sanitizeAutomation(raw: LocalAutomationToggleRecord): LocalAutomationToggleRecord {
  const { overlapResolution, consentedDefinitionDigest, frozen, shown, updatedAt } = raw
  const known = overlapResolution === "keep-existing" || overlapResolution === "transfer-to-factory"
  return {
    enabledLocally: raw.enabledLocally,
    consentedDefinitionDigest:
      typeof consentedDefinitionDigest === "string" ? consentedDefinitionDigest : null,
    ...(known ? { overlapResolution } : {}),
    ...(typeof frozen?.id === "string" && /^[0-9a-f]+$/.test(frozen.id) ? { frozen } : {}),
    ...(typeof shown?.digest === "string" && typeof shown.at === "number"
      ? { shown: { digest: shown.digest, at: shown.at, byAgent: shown.byAgent !== false } }
      : {}),
    updatedAt: typeof updatedAt === "number" ? updatedAt : 0,
  }
}

export function sanitizeCheckout(raw: unknown): CheckoutLocalState {
  const out = emptyCheckoutState()
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out
  const obj = raw as Partial<CheckoutLocalState>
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
