// A computer another computer added as a machine hands its agents no App link. Its App is reached
// through the person's own App, which knows it by a port of its own; a real Claude Code run on such
// a machine printed `http://127.0.0.1:<the machine's port>/…`, which opens nothing on the laptop.

import { beforeAll, expect, test } from "bun:test"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { SERVED_FILE } from "../../src/server/machines/served.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

beforeAll(ensureBuilt)

test("a served machine's replies carry no 127.0.0.1 link; this computer's still do", async () => {
  const repo = await tmpRepo()
  const cockpit = await startCockpit(repo)
  try {
    const started = await repo.run([
      "task",
      "start",
      "count words",
      "--title",
      "Count words",
      "--app",
    ])
    expect(started.json.ok, started.stdout).toBe(true)
    const here = await repo.run(["brief", "plan"])
    expect(String(here.json.app)).toContain(cockpit.base)
    expect((await repo.run(["app", "link", "01-plan.md"])).stdout).toContain(cockpit.base)

    // The laptop added this computer as a machine (`qualitylayer app --for-machine` leaves this mark).
    writeFileSync(
      join(repo.env.QUALITYLAYER_HOME as string, SERVED_FILE),
      `${JSON.stringify({ since: Date.now() })}\n`,
    )
    for (const verb of [["brief", "plan"], ["next"]]) {
      const served = await repo.run(verb)
      expect(served.json.ok, served.stdout).toBe(true)
      expect(served.json.app).toBeUndefined()
      expect(served.stdout).not.toContain("127.0.0.1")
    }
    const link = await repo.run(["app", "link", "01-plan.md"])
    expect(link.json.ok).toBe(false)
    expect(link.stdout).not.toContain("127.0.0.1")
    const board = await repo.run(["status", "--json", "--board"])
    expect(board.stdout).not.toContain("127.0.0.1")
  } finally {
    await cockpit.kill()
    repo.cleanup()
  }
})
