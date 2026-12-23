// The Cockpit starts whatever its helpers meet. Once its lock is written it is the one server of
// this HOME, so a folder it cannot watch or make costs live updates for that folder, never the
// server: a server that dies after its lock leaves a stale lock and a start that reports nothing.

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

beforeAll(ensureBuilt)

let repo: TmpRepo
let cockpit: Cockpit | null = null
beforeEach(async () => {
  repo = await tmpRepo()
})
afterEach(async () => {
  await cockpit?.kill()
  cockpit = null
  repo.cleanup()
})

describe("a Cockpit whose helpers cannot start", () => {
  test("a state folder that is a file leaves the server up and answering", async () => {
    // The watcher makes `projects` and `runs` in the state folder; here the names are taken by files.
    const state = join(repo.home, ".qualitylayer")
    mkdirSync(state, { recursive: true })
    writeFileSync(join(state, "projects"), "not a folder")
    writeFileSync(join(state, "runs"), "not a folder")

    cockpit = await startCockpit(repo)
    // Past the first rescan and the first orphan look, the server still answers with its key.
    await Bun.sleep(1500)
    const answer = await cockpit.api("/api/viewers")
    expect(answer.status).toBe(200)
    expect((await answer.json()) as { tabs: number }).toMatchObject({ ok: true, tabs: 0 })
  })
})
