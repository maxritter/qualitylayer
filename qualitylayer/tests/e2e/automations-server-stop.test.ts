// A local server that wrote an event itself (the App's archive) stays stopped once it is stopped:
// it sends its own events and never starts another server on its way out.

import { afterAll, expect, test } from "bun:test"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pidAlive } from "../../src/core/self.ts"
import { realCtx } from "../../src/ctx.ts"
import { liveLock } from "../../src/server/lock.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

let world: Awaited<ReturnType<typeof tmpRepo>>
const lockFile = () => join(world.env.QUALITYLAYER_HOME as string, "cockpit.lock")

afterAll(() => {
  if (existsSync(lockFile())) {
    const { pid } = JSON.parse(readFileSync(lockFile(), "utf8")) as { pid: number }
    try {
      process.kill(pid, "SIGTERM")
    } catch {
      // already gone
    }
  }
  world.cleanup()
})

test("a server that sent an event of its own stays stopped once it is stopped", async () => {
  world = await tmpRepo()
  // The App's server runs without QUALITYLAYER_NO_COCKPIT; only the suites set it.
  delete world.env.QUALITYLAYER_NO_COCKPIT
  world.env.SHELL = "/bin/sh"
  const out = join(world.root, "told.ndjson")
  writeFileSync(join(world.root, "tell.sh"), `#!/bin/sh\ncat >> "${out}"\n`, { mode: 0o755 })
  const added = await world.run([
    "automations",
    "add",
    "--command",
    `sh "${join(world.root, "tell.sh")}"`,
    "--json",
  ])
  expect(added.json.ok).toBe(true)
  const started = await world.run(["task", "start", "Archive me", "--json"])
  expect(started.json.ok).toBe(true)
  const cockpit = await startCockpit(world)
  const archived = await cockpit.api(
    `/api/tasks/${encodeURIComponent(String(started.json.id))}/archive`,
    { method: "PUT", body: JSON.stringify({ archived: true }) },
  )
  expect(archived.ok).toBe(true)
  const told = () => existsSync(out) && readFileSync(out, "utf8").includes("task.archived")
  for (let tries = 0; !told() && tries < 150; tries++) await Bun.sleep(100)
  expect(told()).toBe(true)
  expect(world.env.HOME).toBe(join(world.root, "home"))
  expect(world.env.QUALITYLAYER_HOME).toBe(join(world.root, "home", ".qualitylayer"))
  const beforeStop = await liveLock(realCtx({ env: world.env, cwd: world.repo }))
  expect(beforeStop?.pid).toBe(cockpit.pid)
  const stopped = await world.run(["app", "stop", "--json"])
  expect(stopped.json).toMatchObject({ ok: true, stopped: true, pid: cockpit.pid })
  expect(pidAlive(cockpit.pid)).toBe(false)
  // A server started by the stopping one writes its lock within this pause.
  await Bun.sleep(3000)
  const remaining = existsSync(lockFile()) ? readFileSync(lockFile(), "utf8") : null
  const remainingPid = remaining === null ? null : (JSON.parse(remaining) as { pid: number }).pid
  expect(
    remaining,
    JSON.stringify({
      stoppedPid: cockpit.pid,
      remainingPid,
      remainingAlive: remainingPid !== null && pidAlive(remainingPid),
    }),
  ).toBeNull()
})
