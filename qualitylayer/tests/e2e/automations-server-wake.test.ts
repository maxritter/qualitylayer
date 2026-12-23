// The other side of a stopped server staying stopped: a workflow command that queued an event, with
// no local server running, still starts one, and that server sends the event.

import { afterAll, expect, test } from "bun:test"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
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

// Rejects a fix that stops every command from waking the server (the events would wait until the
// person next opens the App), as well as one that skips the wake for any command but `serve`.
test.skipIf(process.platform === "win32")(
  "a command that queued an event with no server running starts one, which sends it",
  async () => {
    world = await tmpRepo()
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
    // `automations add` queues nothing, so it starts no server.
    expect(existsSync(lockFile())).toBe(false)
    const started = await world.run(["task", "start", "Wake the sender", "--json"])
    expect(started.json.ok).toBe(true)
    const told = () =>
      existsSync(out) &&
      readFileSync(out, "utf8").includes('"event":"task.created"') &&
      readFileSync(out, "utf8").includes(String(started.json.id))
    for (let tries = 0; !told() && tries < 200; tries++) await Bun.sleep(100)
    expect(told()).toBe(true)
    expect(existsSync(lockFile())).toBe(true)
  },
)
