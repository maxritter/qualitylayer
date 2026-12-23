// An optional, visible hold on heavy machine work: who holds the machine, why and until when. A hold
// of a process that is gone, or whose expected end passed a quarter of an hour ago, reads as free.
// It coordinates heavy holders with each other only: normal `check all` never waits on it. A hold
// belongs to its lease, not its label.

import { describe, expect, test } from "bun:test"
import { type CommandRunner, runCheck } from "../../src/core/checks.ts"
import {
  HOLD_GRACE_MS,
  heavyHoldPath,
  holdHeavy,
  parseUntil,
  readHeavy,
  releaseHeavy,
} from "../../src/core/heavy-hold.ts"
import { checksFirst } from "../../src/core/next/verify.ts"
import type { Ctx } from "../../src/ctx.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { TASK_CARDS } from "../helpers/taskDocs.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

/** The lease `holdHeavy` handed back; fails the test when the hold was refused. */
function leaseOf(held: Awaited<ReturnType<typeof holdHeavy>>): string {
  if (!held.ok) throw Error(held.error.message)
  return held.data.lease
}

/** A process id that is certainly gone: a child that has exited. */
async function deadPid(): Promise<number> {
  const child = Bun.spawn([process.execPath, "-e", ""], { stdout: "ignore", stderr: "ignore" })
  await child.exited
  return child.pid
}

const at = (hours: number, minutes: number) => {
  const date = new Date(2026, 9, 17, hours, minutes, 0, 0)
  return date.getTime()
}

describe("heavy hold", () => {
  test("a hold is written and read back", async () => {
    const { ctx, clock } = memCtx()
    const until = clock.now() + 30 * 60_000
    const held = await holdHeavy(ctx, { holder: "bench", reason: "workflow bench x", until })
    expect(held.ok).toBe(true)
    const lease = leaseOf(held)
    expect(lease).toMatch(/^[0-9a-f-]{20,}$/)
    expect(await readHeavy(ctx)).toEqual({
      holder: "bench",
      reason: "workflow bench x",
      since: clock.now(),
      until,
      pid: process.pid,
      lease,
    })
  })

  test("every hold gets its own opaque lease", async () => {
    const first = memCtx()
    const second = memCtx()
    const a = leaseOf(await holdHeavy(first.ctx, { holder: "bench", reason: "x" }))
    const b = leaseOf(await holdHeavy(second.ctx, { holder: "bench", reason: "x" }))
    expect(a).not.toBe(b)
  })

  test("no file means the machine is free", async () => {
    const { ctx } = memCtx()
    expect(await readHeavy(ctx)).toBeNull()
  })

  test("a hold whose process is gone reads as free", async () => {
    const { ctx, fs, clock } = memCtx()
    const pid = await deadPid()
    await holdHeavy(ctx, { holder: "bench", reason: "x", until: clock.now() + 60_000, pid })
    expect(fs.files.has(heavyHoldPath(ctx))).toBe(true)
    expect(await readHeavy(ctx)).toBeNull()
  })

  test("a hold whose end passed more than 15 minutes ago reads as free", async () => {
    const { ctx, clock } = memCtx()
    const until = clock.now() + 10 * 60_000
    await holdHeavy(ctx, { holder: "bench", reason: "x", until })
    clock.set(until + HOLD_GRACE_MS - 1)
    expect(await readHeavy(ctx)).not.toBeNull()
    clock.set(until + 15 * 60_000 + 1)
    expect(await readHeavy(ctx)).toBeNull()
  })

  test("a hold with no end lasts as long as its process", async () => {
    const { ctx, clock } = memCtx()
    await holdHeavy(ctx, { holder: "bench", reason: "x" })
    clock.set(clock.now() + 24 * 60 * 60_000)
    expect((await readHeavy(ctx))?.until).toBeNull()
  })

  test("another holder cannot take a live hold; a stale one is taken over", async () => {
    const { ctx, clock } = memCtx()
    const live = leaseOf(
      await holdHeavy(ctx, { holder: "a", reason: "first", until: clock.now() + 60_000 }),
    )
    const refused = await holdHeavy(ctx, { holder: "b", reason: "second" })
    expect(refused.ok).toBe(false)
    expect((await readHeavy(ctx))?.holder).toBe("a")
    await releaseHeavy(ctx, live)
    const dead = await deadPid()
    const old = leaseOf(await holdHeavy(ctx, { holder: "a", reason: "first", pid: dead }))
    const taken = await holdHeavy(ctx, { holder: "b", reason: "second" })
    expect(taken.ok).toBe(true)
    expect((await readHeavy(ctx))?.holder).toBe("b")
    expect(leaseOf(taken)).not.toBe(old)
  })

  test("two holders with the same label: the second is refused and the first hold is untouched", async () => {
    const { ctx, clock } = memCtx()
    const first = await holdHeavy(ctx, {
      holder: "workflow bench",
      reason: "run one",
      until: clock.now() + 60_000,
    })
    const lease = leaseOf(first)
    const second = await holdHeavy(ctx, { holder: "workflow bench", reason: "run two" })
    expect(second.ok).toBe(false)
    if (!second.ok) expect(second.error.code).toBe("held")
    expect(await readHeavy(ctx)).toEqual(first.ok ? first.data : null)
    expect((await readHeavy(ctx))?.lease).toBe(lease)
    expect((await readHeavy(ctx))?.reason).toBe("run one")
    expect((await readHeavy(ctx))?.pid).toBe(process.pid)
  })

  test("a wrong lease cannot renew the hold; the right one renews it and keeps since and lease", async () => {
    const { ctx, clock } = memCtx()
    const lease = leaseOf(
      await holdHeavy(ctx, { holder: "bench", reason: "first", until: clock.now() + 60_000 }),
    )
    const since = clock.now()
    clock.set(since + 5_000)
    const wrong = await holdHeavy(ctx, { holder: "bench", reason: "x", lease: "not-the-lease" })
    expect(wrong.ok).toBe(false)
    expect((await readHeavy(ctx))?.reason).toBe("first")
    const renewed = await holdHeavy(ctx, {
      holder: "bench",
      reason: "later end",
      until: clock.now() + 120_000,
      lease,
    })
    expect(renewed.ok).toBe(true)
    const hold = await readHeavy(ctx)
    expect(hold?.lease).toBe(lease)
    expect(hold?.since).toBe(since)
    expect(hold?.reason).toBe("later end")
  })

  test("release needs the hold's own lease; a wrong lease is refused and leaves the hold", async () => {
    const { ctx } = memCtx()
    const lease = leaseOf(await holdHeavy(ctx, { holder: "a", reason: "x" }))
    const other = await releaseHeavy(ctx, "b")
    expect(other.ok && other.data.released).toBe(false)
    // The label is display only: the same label with another lease releases nothing either.
    const sameLabel = await releaseHeavy(ctx, "a")
    expect(sameLabel.ok && sameLabel.data.released).toBe(false)
    expect((await readHeavy(ctx))?.lease).toBe(lease)
    const own = await releaseHeavy(ctx, lease)
    expect(own.ok && own.data.released).toBe(true)
    expect(await readHeavy(ctx)).toBeNull()
  })

  test("a stale hold is released by anyone", async () => {
    const { ctx } = memCtx()
    await holdHeavy(ctx, { holder: "a", reason: "x", pid: await deadPid() })
    const done = await releaseHeavy(ctx, "any-lease")
    expect(done.ok && done.data.released).toBe(true)
  })

  test("HH:MM means the next such local time; an ISO time is read as written", () => {
    expect(parseUntil("14:30", at(10, 0))).toBe(at(14, 30))
    expect(parseUntil("09:00", at(10, 0))).toBe(at(9, 0) + 24 * 60 * 60_000)
    expect(parseUntil("2026-10-17T14:30:00Z", at(10, 0))).toBe(Date.UTC(2026, 9, 17, 14, 30))
    expect(parseUntil("25:00", at(10, 0))).toBeNull()
    expect(parseUntil("soon", at(10, 0))).toBeNull()
  })
})

describe("check all while the machine is held", () => {
  test("another session's live hold never stops check all: it runs and records", async () => {
    const f = await verifyFixture(TASK_CARDS, { checks: false })
    const until = at(23, 45)
    f.clock.set(until - 60 * 60_000)
    await holdHeavy(f.ctx, { holder: "bench", reason: "workflow bench nightly", until })
    const ran: string[] = []
    const runner: CommandRunner = async (command) => {
      ran.push(command)
      return { exit: 0, ms: 5, output: "" }
    }
    expect((await runCheck(f.ctx, f.task, { kind: "all" }, runner)).ok).toBe(true)
    expect(ran.length).toBeGreaterThan(0)
  })

  test("a hold taken from another repository is ignored by check all and by next; heavy holders still coordinate", async () => {
    const f = await verifyFixture(TASK_CARDS, { checks: false })
    // The same machine (QualityLayer home), another checkout: the hold names no repository.
    const elsewhere: Ctx = {
      ...f.ctx,
      env: { cwd: () => "/elsewhere/other-repo", get: (name) => f.ctx.env.get(name) },
    }
    const lease = leaseOf(await holdHeavy(elsewhere, { holder: "bench", reason: "nightly bench" }))
    const ran: string[] = []
    const runner: CommandRunner = async (command) => {
      ran.push(command)
      return { exit: 0, ms: 5, output: "" }
    }
    // Without the holder's lease too: normal work carries none and never waits.
    expect(f.ctx.env.get("QUALITYLAYER_HEAVY_LEASE")).toBeUndefined()
    const checked = await runCheck(f.ctx, f.task, { kind: "all" }, runner)
    expect(checked.ok).toBe(true)
    expect(ran.length).toBeGreaterThan(0)
    // `next` sends the agent to the checks without a word about the hold.
    const next = await checksFirst(f.ctx, f.task)
    expect(next.command).toBe("qualitylayer verify --json")
    expect(next.message).toContain("The project checks passed on this code.")
    expect(JSON.stringify(next)).not.toContain("held")
    // A second explicit heavy hold is still refused while the first is in force.
    const second = await holdHeavy(f.ctx, { holder: "another bench", reason: "x" })
    expect(second.ok).toBe(false)
    if (!second.ok) expect(second.error.code).toBe("held")
    expect((await readHeavy(f.ctx))?.lease).toBe(lease)
  })
})
