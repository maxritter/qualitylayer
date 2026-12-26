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
} from "../../factory-contracts.ts"
import { mutateCheckoutState, readCheckoutGrants } from "./local-state.ts"

export {
  hasValidGrant,
  readCheckoutGrants,
  readFactoriesLocalState,
  setLocalAutomationRecord,
} from "./local-state.ts"
export type { CheckoutLocalState } from "./local-state-shape.ts"

const CHALLENGE_TTL_MS = 5 * 60_000
const MAX_ACTIVE_CHALLENGES = 128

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
