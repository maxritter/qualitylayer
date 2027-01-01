// A Mac stays awake only while an agent works: one caffeinate of the server's, gone with the work, the
// setting or the server.

import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { writeConfig } from "../../src/core/config.ts"
import { holdRound } from "../../src/core/factory-runtime/round-end.ts"
import { pidAlive } from "../../src/core/self.ts"
import { realCtx } from "../../src/ctx.ts"
import { awakeNow, startKeepAwake } from "../../src/server/keep-awake.ts"
import { Hub } from "../../src/server/watch.ts"

/** Stays until it is ended, as caffeinate does. */
const STAND_IN = [process.execPath, "-e", "setInterval(() => {}, 1000)", "--"] as const

test("caffeinate runs while an agent works, and only then", async () => {
  const home = mkdtempSync(join(tmpdir(), "qualitylayer-awake-"))
  const ctx = realCtx({ env: { HOME: home }, cwd: home })
  await ctx.fs.mkdir(ctx.home)
  const hub = new Hub()
  const trigger = {
    ref: { projectId: "shop", checkoutId: "here", factoryId: "nightly" },
    automationId: "hourly",
  }
  const begin = () =>
    holdRound(ctx, trigger, { task: "round", root: join(home, "round"), pid: process.pid })
  const says = async (reason: string) => {
    hub.publish({ type: "run-changed" })
    while ((await awakeNow(ctx, process.pid, "darwin")).reason !== reason) await Bun.sleep(20)
    const { on } = await awakeNow(ctx, process.pid, "darwin")
    const { caffeinate } = await Bun.file(join(ctx.home, "keep-awake.json")).json()
    return { on, caffeinate }
  }
  const ended = async (pid: number) => {
    while (pidAlive(pid)) await Bun.sleep(20)
  }
  const works = "The factory nightly works in the background."
  const stop = startKeepAwake(ctx, hub, "darwin", STAND_IN)
  try {
    expect(await says("No agent works.")).toEqual({ on: false, caffeinate: null })

    await begin()
    const first = await says(works)
    expect(first.on).toBe(true)
    await holdRound(ctx, trigger, undefined)
    expect(await says("No agent works.")).toEqual({ on: false, caffeinate: null })
    await ended(first.caffeinate)

    await begin()
    const second = await says(works)
    await writeConfig(ctx, { keepAwake: false })
    expect(await says("Switched off in Settings.")).toEqual({ on: false, caffeinate: null })
    await ended(second.caffeinate)

    await writeConfig(ctx, { keepAwake: true })
    const third = await says(works)
    stop()
    await ended(third.caffeinate)
  } finally {
    stop()
    rmSync(home, { recursive: true, force: true })
  }
})
