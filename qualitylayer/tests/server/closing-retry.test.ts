import { expect, test } from "bun:test"
import { join } from "node:path"
import { ensureFinalReview, readGate, saveDecision, settle } from "../../src/core/gate/gate.ts"
import { bindSession, keyOf } from "../../src/core/task/binding.ts"
import { readEvents } from "../../src/core/task/store.ts"
import { verifyFixture, writeAgentVerify } from "../helpers/verifyFixture.ts"

/** A change at Verify, bound to one session, whose final approval the person has saved. */
async function approvedChange() {
  const f = await verifyFixture(undefined, { env: { CODEX_SESSION_ID: "build-session" } })
  await f.judge()
  await writeAgentVerify(f)
  const task = await f.reload()
  const review = await ensureFinalReview(f.ctx, task)
  if (!review) throw new Error("Missing Review")
  const saved = await saveDecision(f.ctx, task, "approved", {
    gateId: review.id,
    revision: review.revision,
  })
  expect(saved.ok).toBe(true)
  const approved = await readGate(f.ctx, task)
  if (!approved) throw new Error("Missing approval")
  const shippings = async () =>
    (await readEvents(f.ctx, task)).filter(
      ({ event, to }) => event === "gate_approved" && to === "shipped",
    )
  const bound = () =>
    f.ctx.fs.exists(
      join(f.ctx.home, "projects", task.repoId, "sessions", `${keyOf("build-session")}.json`),
    )
  return { ...f, task, approved, shippings, bound }
}

test("a closing cut off before its transition was recorded records it on the retry", async () => {
  const f = await approvedChange()
  const append = f.ctx.fs.append.bind(f.ctx.fs)
  f.ctx.fs.append = (path, data) => {
    if (data.includes('"to":"shipped"')) throw new Error("Synthetic stop")
    return append(path, data)
  }
  await expect(settle(f.ctx, f.task, f.approved, { app: true })).rejects.toThrow("Synthetic stop")
  f.ctx.fs.append = append
  const interrupted = await f.reload()
  expect(interrupted.stage).toBe("verify")
  expect(await f.shippings()).toHaveLength(0)
  await bindSession(f.ctx, interrupted)
  expect(await f.bound()).toBe(true)

  expect((await settle(f.ctx, interrupted, f.approved, { app: true })).ok).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  expect(await f.shippings()).toMatchObject([{ from: "verify", to: "shipped" }])
  expect(await f.bound()).toBe(false)
})

test("a closing whose record could not be published releases its sessions on the retry and is recorded once", async () => {
  const f = await approvedChange()
  const write = f.ctx.fs.atomicWrite.bind(f.ctx.fs)
  f.ctx.fs.atomicWrite = (path, content, options) => {
    if (path.endsWith("/ship.json")) throw new Error("Synthetic publication failure")
    return write(path, content, options)
  }
  expect((await settle(f.ctx, f.task, f.approved, { app: true })).ok).toBe(false)
  f.ctx.fs.atomicWrite = write
  const interrupted = await f.reload()
  expect(await f.shippings()).toHaveLength(1)
  // The task reads as Verify again, so the session that takes it up is bound to it.
  await bindSession(f.ctx, interrupted)
  expect(await f.bound()).toBe(true)

  expect((await settle(f.ctx, interrupted, f.approved, { app: true })).ok).toBe(true)
  expect(await f.ctx.fs.exists(join(f.task.runtimeDir, "ship.json"))).toBe(true)
  expect(await f.shippings()).toHaveLength(1)
  expect(await f.bound()).toBe(false)
})
