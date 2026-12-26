// Cross-source PR effect claim ledger (`prepared | sending | confirmed | unknown`) keyed WITHOUT
// `factoryId` so two factories or legacy PR watch never duplicate outward side effects.

import type { Ctx } from "../../ctx.ts"
import { projectRuntimeDir } from "../paths.ts"
import type { ForgeKind } from "./forge-command.ts"
import { prEffectLedgerPath } from "./paths.ts"

export type PrEffectState = "prepared" | "sending" | "confirmed" | "unknown"

export type PrEffectClaim = {
  key: string
  forge: ForgeKind
  repository: string
  pullRequest: number
  eventKind: string
  headSha: string
  state: PrEffectState
  claimedBy: string
  claimedAt: number
  updatedAt: number
  detail?: string
}

type PrEffectLedgerFile = {
  version: 1
  claims: Record<string, PrEffectClaim>
}

/**
 * Canonical cross-source effect key — intentionally EXCLUDES `factoryId` so two factories,
 * `standard-pr-watch`, or a webhook never double-comment or double-dispatch on the same PR head!
 */
export function prEffectKey(input: {
  forge: ForgeKind
  repository: string
  pullRequest: number
  eventKind: string
  headSha: string
}): string {
  return [
    input.forge,
    input.repository.toLowerCase(),
    String(input.pullRequest),
    input.eventKind,
    input.headSha,
  ].join("|")
}

async function readLedger(ctx: Ctx, projectId: string): Promise<PrEffectLedgerFile> {
  const path = prEffectLedgerPath(ctx, projectId)
  if (!(await ctx.fs.exists(path))) return { version: 1, claims: Object.create(null) }
  try {
    const raw = JSON.parse(await ctx.fs.readFile(path)) as Partial<PrEffectLedgerFile>
    const claims: Record<string, PrEffectClaim> = Object.create(null)
    if (raw.claims && typeof raw.claims === "object") {
      for (const [k, v] of Object.entries(raw.claims)) {
        if (v && typeof v === "object" && typeof v.state === "string") claims[k] = v
      }
    }
    return { version: 1, claims }
  } catch {
    return { version: 1, claims: Object.create(null) }
  }
}

/** Atomically claim a PR effect across all sources/factories; returns `claimed: false` if already claimed. */
export async function claimPrEffect(
  ctx: Ctx,
  projectId: string,
  input: {
    forge: ForgeKind
    repository: string
    pullRequest: number
    eventKind: string
    headSha: string
    claimedBy: string
  },
): Promise<{ claimed: true; claim: PrEffectClaim } | { claimed: false; existing: PrEffectClaim }> {
  const path = prEffectLedgerPath(ctx, projectId)
  const key = prEffectKey(input)
  await ctx.fs.mkdir(projectRuntimeDir(ctx, projectId))
  return ctx.fs.withLock(`${path}.lock`, async () => {
    const ledger = await readLedger(ctx, projectId)
    const existing = ledger.claims[key]
    if (existing) return { claimed: false as const, existing }
    const now = ctx.clock.now()
    const claim: PrEffectClaim = {
      key,
      forge: input.forge,
      repository: input.repository,
      pullRequest: input.pullRequest,
      eventKind: input.eventKind,
      headSha: input.headSha,
      state: "prepared",
      claimedBy: input.claimedBy,
      claimedAt: now,
      updatedAt: now,
    }
    // Bound ledger to newest 500 claims to keep home caps tight.
    const entries = Object.entries(ledger.claims)
    if (entries.length >= 500) {
      entries.sort((a, b) => a[1].updatedAt - b[1].updatedAt)
      for (const [oldKey] of entries.slice(0, entries.length - 499)) {
        delete ledger.claims[oldKey]
      }
    }
    ledger.claims[key] = claim
    await ctx.fs.atomicWrite(path, `${JSON.stringify(ledger, null, 2)}\n`)
    return { claimed: true as const, claim }
  })
}

/** Transition a claimed PR effect through `sending` -> `confirmed` (or `unknown` on crash/ambiguity). */
export async function updatePrEffectState(
  ctx: Ctx,
  projectId: string,
  key: string,
  state: PrEffectState,
  detail?: string,
): Promise<PrEffectClaim | null> {
  const path = prEffectLedgerPath(ctx, projectId)
  await ctx.fs.mkdir(projectRuntimeDir(ctx, projectId))
  return ctx.fs.withLock(`${path}.lock`, async () => {
    const ledger = await readLedger(ctx, projectId)
    const existing = ledger.claims[key]
    if (!existing) return null
    const updated: PrEffectClaim = {
      ...existing,
      state,
      updatedAt: ctx.clock.now(),
      ...(detail ? { detail } : {}),
    }
    ledger.claims[key] = updated
    await ctx.fs.atomicWrite(path, `${JSON.stringify(ledger, null, 2)}\n`)
    return updated
  })
}
