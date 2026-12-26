// Checkout-scoped machine state (`factories.local.json`): the grants and automation switches of this
// computer, read and changed under one lock.

import type { Ctx } from "../../ctx.ts"
import type {
  ComponentCapability,
  ComponentGrant,
  ComponentScope,
} from "../../factory-contracts.ts"
import { projectRuntimeDir } from "../paths.ts"
import {
  type CheckoutLocalState,
  emptyCheckoutState,
  emptyFileState,
  type FactoriesLocalStateV2,
  type LocalAutomationToggleRecord,
  sanitizeCheckout,
} from "./local-state-shape.ts"
import { factoryLocalStatePath } from "./paths.ts"

export type { LocalAutomationToggleRecord } from "./local-state-shape.ts"

/** Read checkout-scoped `factories.local.json` (auto-upgrading schema v1 in memory). */
export async function readFactoriesLocalState(
  ctx: Ctx,
  projectId: string,
): Promise<FactoriesLocalStateV2> {
  const path = factoryLocalStatePath(ctx, projectId)
  if (!(await ctx.fs.exists(path))) return emptyFileState()
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(path)) as Record<string, unknown>
    const out = emptyFileState()
    if (parsed.schemaVersion === 2 && parsed.checkouts && typeof parsed.checkouts === "object") {
      for (const [checkoutId, entry] of Object.entries(
        parsed.checkouts as Record<string, unknown>,
      )) {
        out.checkouts[checkoutId] = sanitizeCheckout(entry)
      }
      return out
    }
    // Lossless upgrade from v1 shape (flat grants/automations/roleMaps under default checkout key).
    if (parsed.schemaVersion === 1 || Array.isArray(parsed.grants)) {
      out.checkouts.default = sanitizeCheckout(parsed)
    }
    return out
  } catch {
    return emptyFileState()
  }
}

export async function mutateCheckoutState<T>(
  ctx: Ctx,
  scope: ComponentScope,
  fn: (state: CheckoutLocalState) => T | Promise<T>,
): Promise<T> {
  const path = factoryLocalStatePath(ctx, scope.projectId)
  await ctx.fs.mkdir(projectRuntimeDir(ctx, scope.projectId))
  return ctx.fs.withLock(`${path}.lock`, async () => {
    const file = await readFactoriesLocalState(ctx, scope.projectId)
    const current = file.checkouts[scope.checkoutId] ?? emptyCheckoutState()
    const result = await fn(current)
    file.checkouts[scope.checkoutId] = current
    await ctx.fs.atomicWrite(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
    return result
  })
}

export async function readCheckoutGrants(
  ctx: Ctx,
  scope: ComponentScope,
): Promise<{ epoch: number; grants: ComponentGrant[] }> {
  const file = await readFactoriesLocalState(ctx, scope.projectId)
  const checkout = file.checkouts[scope.checkoutId] ?? emptyCheckoutState()
  return { epoch: checkout.epoch, grants: [...checkout.grants] }
}

/**
 * Verify whether an exact digest-bound grant exists for `(scope, kind, id, digest)` and every
 * required capability. Any byte edit changes `digest` and fails closed immediately.
 */
export async function hasValidGrant(
  ctx: Ctx,
  scope: ComponentScope,
  query: {
    kind: ComponentGrant["kind"]
    id: string
    digest: string
    capabilities?: readonly ComponentCapability[]
  },
): Promise<boolean> {
  const { grants } = await readCheckoutGrants(ctx, scope)
  return grants.some((g) => {
    if (g.kind !== query.kind || g.id !== query.id || g.digest !== query.digest) return false
    if (!query.capabilities || query.capabilities.length === 0) return true
    const held = new Set(g.capabilities ?? [])
    return query.capabilities.every((cap) => held.has(cap))
  })
}

export async function readLocalAutomationRecord(
  ctx: Ctx,
  scope: ComponentScope,
  factoryId: string,
  automationId: string,
): Promise<LocalAutomationToggleRecord | null> {
  const file = await readFactoriesLocalState(ctx, scope.projectId)
  const checkout = file.checkouts[scope.checkoutId]
  return checkout?.automations[`${factoryId}::${automationId}`] ?? null
}

export async function setLocalAutomationRecord(
  ctx: Ctx,
  scope: ComponentScope,
  factoryId: string,
  automationId: string,
  patch: {
    enabledLocally: boolean
    consentedDefinitionDigest: string | null
    overlapResolution?: "keep-existing" | "transfer-to-factory"
  },
): Promise<{ record: LocalAutomationToggleRecord; epoch: number }> {
  return mutateCheckoutState(ctx, scope, (checkout) => {
    const key = `${factoryId}::${automationId}`
    const prev = checkout.automations[key]
    const record: LocalAutomationToggleRecord = {
      enabledLocally: patch.enabledLocally,
      consentedDefinitionDigest: patch.consentedDefinitionDigest,
      ...(patch.overlapResolution
        ? { overlapResolution: patch.overlapResolution }
        : prev?.overlapResolution
          ? { overlapResolution: prev.overlapResolution }
          : {}),
      updatedAt: ctx.clock.now(),
    }
    checkout.automations[key] = record
    checkout.epoch += 1
    return { record, epoch: checkout.epoch }
  })
}
