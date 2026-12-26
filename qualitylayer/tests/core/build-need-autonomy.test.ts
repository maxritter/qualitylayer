import { expect, test } from "bun:test"
import { join } from "node:path"
import { readBuildRecord } from "../../src/core/docs/build-log.ts"
import { markSet, readNeeds, recordNeed, waitForNeed } from "../../src/core/need/need.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { appendEvent, type Task } from "../../src/core/task/store.ts"
import { verificationCurrent } from "../../src/core/verification.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

const task = { runtimeDir: "/state/task", repoRoot: "/repo" }
const input = { words: "A Pi login. The account cannot authenticate.", for: "T25", kind: "login" }

test("a counted failed judge does not strand an unchecked card blocked only by its human prerequisite", async () => {
  const f = await verifyFixture()
  await f.judge(false)
  await f.finishFix()
  const current = await f.reload()
  expect(current.stage).toBe("verify")
  expect(current.iterations).toBe(1)
  const cards = join(current.dir, "agents/02-implement.md")
  await f.ctx.fs.writeFile(
    cards,
    (await f.ctx.fs.readFile(cards)).replace(/- \[x\] T2\b/, "- [ ] T2"),
  )
  expect((await recordNeed(f.ctx, current, { ...input, for: "T2" })).ok).toBe(true)
  const reply = await verifyVerbCmd(f.ctx, "recheck")
  if (!reply.ok) throw new Error(reply.error.message)
  expect((await f.reload()).stage).toBe("verify")
  expect(reply.data.phase).toBe("verify")
  expect(await f.ctx.fs.readFile(cards)).toContain("- [ ] T2")
  expect(await readNeeds(f.ctx, current)).toMatchObject([{ for: "T2", state: "open" }])
  expect((await readBuildRecord(f.ctx, current)).verification.at(-1)?.result).toBe("fail")
  expect(await verificationCurrent(f.ctx, current)).toBe(false)
})

test("post-approval need wait returns immediately and keeps the need unverified for Verify's review", async () => {
  for (const stage of ["implement", "verify"] as const) {
    const { ctx, clock } = memCtx()
    expect((await recordNeed(ctx, task, input)).ok).toBe(true)
    const start = clock.now()
    let beats = 0
    const current = { ...task, stage }
    const waited = await waitForNeed(ctx, current, "T25", async () => {
      beats++
    })
    expect(waited.ok && waited.data).toMatchObject({ state: "deferred", until: "verify" })
    expect(clock.now()).toBe(start)
    expect(beats).toBe(0)
    expect(await readNeeds(ctx, task)).toMatchObject([
      { for: "T25", state: "open", set: null, resolved: null, waiting: null, told: false },
    ])
    const saved = await ctx.fs.readFile(`${task.runtimeDir}/needs.json`)
    await waitForNeed(
      ctx,
      current,
      "T25",
      async () => {
        beats++
      },
      { untilEvent: true },
    )
    expect(await ctx.fs.readFile(`${task.runtimeDir}/needs.json`)).toBe(saved)
    expect(clock.now()).toBe(start)
    expect(beats).toBe(0)
  }
})

test("an old human wait is cleared without changing its unresolved evidence", async () => {
  const { ctx, clock } = memCtx()
  await recordNeed(ctx, task, input)
  const needs = await readNeeds(ctx, task)
  await ctx.fs.writeFile(
    `${task.runtimeDir}/needs.json`,
    JSON.stringify({ needs: needs.map((need) => ({ ...need, waiting: clock.now() })) }),
  )
  const waited = await waitForNeed(ctx, { ...task, stage: "verify" }, "T25", async () => {})
  expect(waited.ok && waited.data.state).toBe("deferred")
  expect(await readNeeds(ctx, task)).toMatchObject([
    { state: "open", waiting: null, what: "A Pi login", check: null, set: null, resolved: null },
  ])
})

test("a note already supplied during the build is delivered for a real check, never counted as resolved", async () => {
  const { ctx, clock } = memCtx()
  await recordNeed(ctx, task, input)
  await markSet(ctx, task, "T25", "Signed in in the local client")
  const start = clock.now()
  const waited = await waitForNeed(ctx, { ...task, stage: "verify" }, "T25", async () => {})
  expect(waited.ok && waited.data).toMatchObject({ state: "set" })
  expect(waited.ok && "then_do" in waited.data && waited.data.then_do).toContain("without printing")
  expect(clock.now()).toBe(start)
  expect(await readNeeds(ctx, task)).toMatchObject([{ state: "set", told: true, resolved: null }])
})

test("Verify, turned to the person, picks up an actual human note with the original need identity", async () => {
  const { ctx } = memCtx()
  await recordNeed(ctx, task, input)
  // A judgement passed and stands: the page is the person's (mode `yours`).
  const yours = { ...task, stage: "verify" as const }
  await appendEvent(ctx, yours as unknown as Task, {
    event: "verify_result",
    passed: true,
    iteration: 1,
  })
  await markSet(ctx, task, "T25", "Signed in now")
  const waited = await waitForNeed(ctx, yours, "T25", async () => {})
  expect(waited.ok && waited.data).toMatchObject({
    state: "set",
    need: { for: "T25", set: { note: "Signed in now" } },
  })
  expect(await readNeeds(ctx, task)).toMatchObject([{ state: "set", resolved: null }])
})
