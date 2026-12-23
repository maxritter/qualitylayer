// Checkout-scoped machine trust store (`factories.local.json` schema v2) and challenge-backed
// human consent authority (`consent/prepare` -> `consent/confirm` -> `revokeGrant`).
// Hard security invariant: no command can grant consent — only an authenticated human
// browser/App session completing a single-use challenge bound to exact digest & epoch.

import { randomBytes, timingSafeEqual } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import type {
  ComponentCapability,
  ComponentConsentChallenge,
  ComponentGrant,
  ComponentScope,
  FactoryRoleId,
  WorkerBindingSpec,
} from "../../factory-contracts.ts"
import { projectRuntimeDir } from "../paths.ts"
import { factoryLocalStatePath } from "./paths.ts"

export const LOCAL_STATE_SCHEMA_VERSION = 2 as const
const CHALLENGE_TTL_MS = 5 * 60_000
const MAX_ACTIVE_CHALLENGES = 128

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

function emptyCheckoutState(): CheckoutLocalState {
  return {
    epoch: 0,
    grants: [],
    automations: Object.create(null) as Record<string, LocalAutomationToggleRecord>,
    roleMaps: Object.create(null) as Partial<Record<FactoryRoleId, WorkerBindingSpec>>,
    localTools: Object.create(null) as Record<string, string>,
  }
}

function emptyFileState(): FactoriesLocalStateV2 {
  return {
    schemaVersion: LOCAL_STATE_SCHEMA_VERSION,
    checkouts: Object.create(null) as Record<string, CheckoutLocalState>,
  }
}

function sanitizeCheckout(raw: unknown): CheckoutLocalState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyCheckoutState()
  const obj = raw as Partial<CheckoutLocalState>
  const epoch =
    typeof obj.epoch === "number" && Number.isSafeInteger(obj.epoch) && obj.epoch >= 0
      ? obj.epoch
      : 0
  const grants: ComponentGrant[] = Array.isArray(obj.grants)
    ? obj.grants.filter(
        (g): g is ComponentGrant =>
          Boolean(g) &&
          typeof g === "object" &&
          typeof g.kind === "string" &&
          typeof g.id === "string" &&
          typeof g.digest === "string" &&
          typeof g.grantedAt === "number",
      )
    : []
  const automations: Record<string, LocalAutomationToggleRecord> = Object.create(null)
  if (obj.automations && typeof obj.automations === "object") {
    for (const [k, v] of Object.entries(obj.automations)) {
      if (v && typeof v === "object" && typeof v.enabledLocally === "boolean") {
        automations[k] = {
          enabledLocally: v.enabledLocally,
          consentedDefinitionDigest:
            typeof v.consentedDefinitionDigest === "string" ? v.consentedDefinitionDigest : null,
          ...(v.overlapResolution === "keep-existing" ||
          v.overlapResolution === "transfer-to-factory"
            ? { overlapResolution: v.overlapResolution }
            : {}),
          updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : 0,
        }
      }
    }
  }
  const roleMaps: Partial<Record<FactoryRoleId, WorkerBindingSpec>> = Object.create(null)
  if (obj.roleMaps && typeof obj.roleMaps === "object") {
    for (const [k, v] of Object.entries(obj.roleMaps)) {
      if (v && typeof v === "object" && typeof (v as WorkerBindingSpec).agent === "string") {
        roleMaps[k as FactoryRoleId] = v as WorkerBindingSpec
      }
    }
  }
  const localTools: Record<string, string> = Object.create(null)
  if (obj.localTools && typeof obj.localTools === "object") {
    for (const [k, v] of Object.entries(obj.localTools)) {
      if (typeof v === "string") localTools[k] = v
    }
  }
  return { epoch, grants, automations, roleMaps, localTools }
}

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

async function mutateCheckoutState<T>(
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

type PendingChallenge = {
  challenge: string
  sessionId: string
  scope: ComponentScope
  kind: ComponentGrant["kind"]
  id: string
  digest: string
  capabilities?: readonly ComponentCapability[]
  expectedEpoch: number
  summary: string
  expiresAt: number
}

export type ConsentErrorCode = "conflict" | "forbidden" | "invalid_challenge" | "expired"

export type ConsentResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: ConsentErrorCode; message: string; currentEpoch?: number }

function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/**
 * Server-owned challenge-backed human consent authority.
 * Challenges are ephemeral, bound to one authenticated human browser/App `sessionId`, one checkout
 * `scope`, one exact `digest`, and one `expectedEpoch`, and consumed single-use on confirm.
 */
export class HumanConsentAuthority {
  private readonly pending = new Map<string, PendingChallenge>()

  private prune(now: number): void {
    for (const [token, entry] of this.pending) {
      if (entry.expiresAt <= now) this.pending.delete(token)
    }
    while (this.pending.size >= MAX_ACTIVE_CHALLENGES) {
      const oldest = this.pending.keys().next().value
      if (oldest === undefined) break
      this.pending.delete(oldest)
    }
  }

  async prepare(
    ctx: Ctx,
    sessionId: string | null,
    scope: ComponentScope,
    input: {
      kind: ComponentGrant["kind"]
      id: string
      digest: string
      capabilities?: readonly ComponentCapability[]
      expectedEpoch: number
      summary?: string
    },
  ): Promise<ConsentResult<ComponentConsentChallenge>> {
    if (!sessionId) {
      return {
        ok: false,
        code: "forbidden",
        message: "Human confirmation requires an authenticated App browser session.",
      }
    }
    if (!input.id || !/^[a-f0-9]{16,128}$/i.test(input.digest)) {
      return {
        ok: false,
        code: "invalid_challenge",
        message: "Consent requires a valid component id and SHA digest.",
      }
    }
    const { epoch } = await readCheckoutGrants(ctx, scope)
    if (input.expectedEpoch !== epoch) {
      return {
        ok: false,
        code: "conflict",
        message: `Trust epoch changed (expected ${input.expectedEpoch}, current ${epoch}). Refresh and confirm again.`,
        currentEpoch: epoch,
      }
    }
    const now = ctx.clock.now()
    this.prune(now)
    const challenge = randomBytes(24).toString("hex")
    const summary =
      input.summary ??
      `Allow ${input.kind} "${input.id}" (${input.capabilities?.join(", ") || "execute"}) at digest ${input.digest.slice(0, 12)}`
    const expiresAt = now + CHALLENGE_TTL_MS
    this.pending.set(challenge, {
      challenge,
      sessionId,
      scope: { ...scope },
      kind: input.kind,
      id: input.id,
      digest: input.digest,
      capabilities: input.capabilities ? [...input.capabilities] : undefined,
      expectedEpoch: input.expectedEpoch,
      summary,
      expiresAt,
    })
    return { ok: true, data: { challenge, digest: input.digest, summary, expiresAt } }
  }

  async confirm(
    ctx: Ctx,
    sessionId: string | null,
    scope: ComponentScope,
    input: { challenge: string; digest: string; expectedEpoch: number },
  ): Promise<ConsentResult<{ grant: ComponentGrant; epoch: number }>> {
    if (!sessionId) {
      return {
        ok: false,
        code: "forbidden",
        message: "Human confirmation requires an authenticated App browser session.",
      }
    }
    const now = ctx.clock.now()
    this.prune(now)
    const entry = this.pending.get(input.challenge)
    if (!entry) {
      return {
        ok: false,
        code: "invalid_challenge",
        message: "Consent challenge is missing, already used, or expired.",
      }
    }
    if (entry.expiresAt <= now) {
      this.pending.delete(input.challenge)
      return { ok: false, code: "expired", message: "Consent challenge expired. Prepare again." }
    }
    if (
      !constantTimeEqual(entry.sessionId, sessionId) ||
      entry.scope.projectId !== scope.projectId ||
      entry.scope.checkoutId !== scope.checkoutId ||
      !constantTimeEqual(entry.digest, input.digest)
    ) {
      return {
        ok: false,
        code: "forbidden",
        message: "Consent challenge does not match this session, checkout, or digest.",
      }
    }
    // Single-use consumption before lock mutation.
    this.pending.delete(input.challenge)

    return mutateCheckoutState<ConsentResult<{ grant: ComponentGrant; epoch: number }>>(
      ctx,
      scope,
      (checkout) => {
        if (checkout.epoch !== input.expectedEpoch || checkout.epoch !== entry.expectedEpoch) {
          return {
            ok: false,
            code: "conflict",
            message: `Trust epoch changed (expected ${input.expectedEpoch}, current ${checkout.epoch}).`,
            currentEpoch: checkout.epoch,
          }
        }
        const grant: ComponentGrant = {
          kind: entry.kind,
          id: entry.id,
          digest: entry.digest,
          ...(entry.capabilities && entry.capabilities.length > 0
            ? { capabilities: [...entry.capabilities] }
            : {}),
          grantedAt: now,
          summary: entry.summary,
        }
        // Replace any earlier grant for the same (kind, id) so stale digests don't accumulate.
        checkout.grants = [
          ...checkout.grants.filter((g) => !(g.kind === grant.kind && g.id === grant.id)),
          grant,
        ]
        checkout.epoch += 1
        return { ok: true, data: { grant, epoch: checkout.epoch } }
      },
    )
  }

  async revoke(
    ctx: Ctx,
    sessionId: string | null,
    scope: ComponentScope,
    input: { kind: ComponentGrant["kind"]; id: string; digest: string; expectedEpoch: number },
  ): Promise<ConsentResult<{ epoch: number }>> {
    if (!sessionId) {
      return {
        ok: false,
        code: "forbidden",
        message: "Revoking consent requires an authenticated App browser session.",
      }
    }
    return revokeGrant(ctx, scope, input)
  }
}

/** Take a permission back. It only makes things stricter, so the command line may do it too. */
export function revokeGrant(
  ctx: Ctx,
  scope: ComponentScope,
  input: { kind: ComponentGrant["kind"]; id: string; digest: string; expectedEpoch: number },
): Promise<ConsentResult<{ epoch: number }>> {
  return mutateCheckoutState<ConsentResult<{ epoch: number }>>(ctx, scope, (checkout) => {
    if (checkout.epoch !== input.expectedEpoch) {
      return {
        ok: false,
        code: "conflict",
        message: `Trust epoch changed (expected ${input.expectedEpoch}, current ${checkout.epoch}).`,
        currentEpoch: checkout.epoch,
      }
    }
    checkout.grants = checkout.grants.filter(
      (g) => !(g.kind === input.kind && g.id === input.id && g.digest === input.digest),
    )
    checkout.epoch += 1
    return { ok: true, data: { epoch: checkout.epoch } }
  })
}

export const humanConsentAuthority = new HumanConsentAuthority()
