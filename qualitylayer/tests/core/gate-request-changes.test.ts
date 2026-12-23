import { expect, test } from "bun:test"
import { join } from "node:path"
import { readComments } from "../../src/core/gate/comments.ts"
import { readDecided, writeDecided } from "../../src/core/gate/decided.ts"
import { open, readGate, record, settle } from "../../src/core/gate/gate.ts"
import { served } from "../../src/core/next/reply.ts"
import { jsonBytes } from "../../src/core/records/contract.ts"
import { planUpgradeWorld } from "../helpers/answer-upgrade.ts"

test("a real Plan change request retains its exact gate/native binding without creating an annotation or approval", async () => {
  const w = await planUpgradeWorld()
  expect((await open(w.ctx, w.task, "01-plan.md")).ok).toBe(true)
  const before = await readGate(w.ctx, w.task)
  if (!before) throw new Error("Missing real Plan gate")
  const origin = {
    kind: "question" as const,
    id: "plan-review",
    number: 1,
    receipt: "native-receipt",
    action: "Request changes",
  }
  expect(
    (
      await record(w.ctx, w.task, "changes", {
        by: "cockpit",
        remark: "approve",
        gateId: before.id,
        origin,
      })
    ).ok,
  ).toBe(true)
  const gate = await readGate(w.ctx, w.task)
  expect(gate?.decision).toBe("changes")
  expect(gate?.requestChanges).toEqual({
    text: "approve",
    at: w.clock.now(),
    by: "cockpit",
    gate: before.id,
    revision: before.revision,
    origin,
  })
  expect((await readDecided(w.ctx, w.task)).at(-1)?.requestChanges).toEqual(gate?.requestChanges)
  expect(await readComments(w.ctx, w.task)).toEqual([])
  if (!gate) throw new Error("Missing change decision")
  const result = await settle(w.ctx, w.task, gate)
  expect(result.ok && result.data).toMatchObject({
    decision: "changes",
    requestChanges: gate.requestChanges,
  })
  expect(w.task.stage).toBe("plan")
  const retriedReply = await served(w.ctx, { task: w.task.slug, phase: "plan" })
  expect(retriedReply.ok && retriedReply.data.requestChanges).toEqual(gate.requestChanges)
  expect((await record(w.ctx, w.task, "approved", { by: "cockpit", gateId: before.id })).ok).toBe(
    false,
  )
})

test("decision writes preserve unknown original history, retry idempotently and refuse corrupt replacement", async () => {
  const w = await planUpgradeWorld()
  const path = join(w.task.runtimeDir, "decided.json")
  const historical = {
    gate: "old",
    target: "03-plan.md",
    at: 1,
    by: "Historical author",
    decision: "approved" as const,
    items: {},
    unknown: { preserve: [1, 2] },
  }
  await w.ctx.fs.writeFile(
    path,
    jsonBytes({ schemaFuture: { retain: true }, decided: [historical] }),
  )
  const entry = {
    gate: "new",
    target: "01-plan.md",
    at: 2,
    by: "cockpit",
    decision: "changes" as const,
    items: {},
  }
  await writeDecided(w.ctx, w.task, entry)
  const stored = JSON.parse(await w.ctx.fs.readFile(path))
  expect(stored.schemaFuture).toEqual({ retain: true })
  expect(stored.decided).toEqual([historical, entry])
  await writeDecided(w.ctx, w.task, entry)
  expect(await readDecided(w.ctx, w.task)).toHaveLength(2)
  await expect(writeDecided(w.ctx, w.task, { ...entry, decision: "approved" })).rejects.toThrow(
    "immutable",
  )
  await w.ctx.fs.writeFile(path, "{corrupt ORIGINAL")
  await expect(writeDecided(w.ctx, w.task, entry)).rejects.toThrow()
  expect(await w.ctx.fs.readFile(path)).toBe("{corrupt ORIGINAL")
})
