// Checkout-scoped machine state (`factories.local.json`): the automation switches, agent roles and tool
// paths of this computer, read and changed under one lock.

import type { Ctx } from "../../ctx.ts"
import type { ComponentScope } from "../../factory-contracts.ts"
import { projectRuntimeDir } from "../paths.ts"
import {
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
    // Until version 18: the first shape of the file, one flat entry without a checkout.
    if (parsed.schemaVersion === 1) out.checkouts.default = sanitizeCheckout(parsed)
    return out
  } catch {
    return emptyFileState()
  }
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
  changed: Partial<Omit<LocalAutomationToggleRecord, "updatedAt">>,
): Promise<void> {
  const path = factoryLocalStatePath(ctx, scope.projectId)
  await ctx.fs.mkdir(projectRuntimeDir(ctx, scope.projectId))
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const file = await readFactoriesLocalState(ctx, scope.projectId)
    const checkout = file.checkouts[scope.checkoutId] ?? emptyCheckoutState()
    file.checkouts[scope.checkoutId] = checkout
    const key = `${factoryId}::${automationId}`
    checkout.automations[key] = {
      enabledLocally: false,
      consentedDefinitionDigest: null,
      ...checkout.automations[key],
      ...changed,
      updatedAt: ctx.clock.now(),
    }
    await ctx.fs.atomicWrite(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
  })
}
