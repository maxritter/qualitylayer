import { expect, test } from "bun:test"
import { join } from "node:path"
import { writeConfig } from "../../src/core/config.ts"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { reviewSettled } from "../../src/core/gate/gate.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { openItemsOf } from "../../src/core/open-items.ts"
import { parseQualityPass, readQualityLog } from "../../src/core/polish.ts"
import { owedQuality } from "../../src/core/polish-parse.ts"
import { readEvents } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { proveSteps, verifyFixture, writeAgentVerify } from "../helpers/verifyFixture.ts"

/** Verify's mode as the task stands now. */
const modeOf = async (f: Awaited<ReturnType<typeof verifyFixture>>) =>
  readVerifyMode(f.ctx, await f.reload())

test("advisory scanner coverage remains recorded without trapping a passing review", async () => {
  const f = await verifyFixture(undefined, { trust: "files supplied by users" })
  await f.judge()
  const task = await f.reload()
  expect(task.stage).toBe("verify")
  expect(await modeOf(f)).toBe("yours")
  const file = join(task.dir, "agents/03-verify.md")
  const before = await f.ctx.fs.readFile(file)
  await f.ctx.fs.writeFile(
    file,
    before.replace(
      "**Result:** done · nothing severe in the change",
      "**Result:** done · manually reviewed the change\n**Not checked:** Betterleaks and OpenGrep are unavailable",
    ),
  )
  expect(owedQuality(["security"], parseQualityPass(await readQualityLog(f.ctx, task)))).toEqual([
    expect.objectContaining({ kind: "coverage" }),
  ])
  expect(await reviewSettled(f.ctx, task)).toBe(true)
  expect((await openItemsOf(f.ctx, task)).filter((item) => item.source === "quality")).toEqual([])
})

test("a new severe finding remains required work and the recheck reopens Verify instead of another approval", async () => {
  const f = await verifyFixture(undefined, { trust: "files supplied by users" })
  await f.judge()
  const task = await f.reload()
  const file = join(task.dir, "agents/03-verify.md")
  await f.ctx.fs.writeFile(
    file,
    (await f.ctx.fs.readFile(file)).replace(
      "**Result:** done · nothing severe in the change",
      "**Result:** found one issue\n- [ ] S1 high · the input reaches an unchecked command",
    ),
  )
  expect(await reviewSettled(f.ctx, task)).toBe(false)
  const reply = await verifyVerbCmd(f.ctx, "recheck")
  expect(reply.ok).toBe(true)
  expect(await modeOf(f)).toBe("rechecking")
})

async function withoutJudge() {
  const f = await verifyFixture()
  await writeConfig(f.ctx, { independentReview: { enabled: false } })
  await proveSteps(f)
  const reply = await verifyVerbCmd(f.ctx, "judge")
  expect(reply.ok).toBe(true)
  expect(await modeOf(f)).toBe("yours")
  await writeAgentVerify(f)
  expect(await reviewSettled(f.ctx, await f.reload())).toBe(true)
  return f
}

test("independent review off still requires current evidence after production changes", async () => {
  const f = await withoutJudge()
  f.changeCode()
  f.commitCode()
  expect(await reviewSettled(f.ctx, await f.reload())).toBe(false)
  // The recheck reopens the review; its first move is the checks on the changed code.
  const checks = await verifyVerbCmd(f.ctx, "recheck")
  expect(checks.ok).toBe(true)
  expect(await modeOf(f)).toBe("rechecking")
  expect(checks.ok && checks.data.command).toBe("qualitylayer verify --json")
})

test("the checks-only receipt stays bound to the approved context", async () => {
  const f = await withoutJudge()
  const task = await f.reload()
  const file = join(task.dir, "agents/02-implement.md")
  await f.ctx.fs.writeFile(
    file,
    appendToSection(
      await f.ctx.fs.readFile(file),
      "Notes",
      "- Plan (tactical): change the output contract",
    ),
  )
  expect(await reviewSettled(f.ctx, task)).toBe(false)
  // Without an independent judge the recheck is the checks: green on this context, the review is
  // reopened, checked again and the person's once more, with a receipt bound to the new context.
  expect((await verifyVerbCmd(f.ctx, "recheck")).ok).toBe(true)
  const events = await readEvents(f.ctx, await f.reload())
  expect(events.filter((e) => e.event === "verify_reopened")).toHaveLength(1)
  expect(await modeOf(f)).toBe("yours")
  expect(await reviewSettled(f.ctx, await f.reload())).toBe(true)
})

test("a missing passing receipt cannot approve a completed-looking record", async () => {
  const f = await verifyFixture()
  await f.judge()
  const task = await f.reload()
  await f.ctx.fs.remove(join(task.runtimeDir, "verification.json"))
  expect(await reviewSettled(f.ctx, task)).toBe(false)
})

test("a red project check after the pass returns to actionable verification", async () => {
  const f = await verifyFixture()
  await f.judge()
  await f.recordChecks(1)
  expect(await reviewSettled(f.ctx, await f.reload())).toBe(false)
  const reply = await verifyVerbCmd(f.ctx, "recheck")
  expect(reply.ok).toBe(true)
  // The final full check withdrew the pass: a fix round is Verify's next move.
  expect(await modeOf(f)).toBe("fixing")
})
