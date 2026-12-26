// The person's permission for a component: for the checkout, the capabilities and the few minutes it was
// asked for, and nothing beyond them.

import { expect, test } from "bun:test"
import {
  HumanConsentAuthority,
  hasValidGrant,
} from "../../src/core/factory-runtime/component-consent.ts"
import type { ComponentCapability } from "../../src/factory-contracts.ts"
import { memCtx } from "../helpers/memCtx.ts"

const HERE = { projectId: "project", checkoutId: "here" }
const component = { kind: "component" as const, id: "local/lineage", digest: "a".repeat(64) }

async function asked(capabilities: ComponentCapability[] = ["view"]) {
  const mem = memCtx()
  const consent = new HumanConsentAuthority()
  const input = { ...component, capabilities, expectedEpoch: 0 }
  const prepared = await consent.prepare(mem.ctx, "browser", HERE, input)
  if (!prepared.ok) throw new Error(prepared.message)
  const { challenge, digest } = prepared.data
  const confirm = (scope = HERE) =>
    consent.confirm(mem.ctx, "browser", scope, { challenge, digest, expectedEpoch: 0 })
  return { ...mem, confirm }
}

test("asked in one checkout it cannot be given for another", async () => {
  const { ctx, confirm } = await asked()
  const elsewhere = { ...HERE, checkoutId: "elsewhere" }
  expect(await confirm(elsewhere)).toMatchObject({ ok: false, code: "forbidden" })
  expect(await hasValidGrant(ctx, elsewhere, component)).toBe(false)
  expect((await confirm()).ok).toBe(true)
  expect(await hasValidGrant(ctx, HERE, component)).toBe(true)
})

test("for one capability it does not cover a component that asks for two", async () => {
  const { ctx, confirm } = await asked(["view"])
  expect((await confirm()).ok).toBe(true)
  const allows = (capabilities: ComponentCapability[]) =>
    hasValidGrant(ctx, HERE, { ...component, capabilities })
  expect(await allows(["view"])).toBe(true)
  expect(await allows(["view", "commands"])).toBe(false)
})

test("a question left open for more than five minutes is asked again", async () => {
  const { clock, confirm } = await asked()
  clock.set(clock.now() + 6 * 60_000)
  expect((await confirm()).ok).toBe(false)
})
