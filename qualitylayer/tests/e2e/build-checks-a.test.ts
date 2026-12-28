// The second session: from `/ql implement <task>` to `shipped`, in the terminal, from any checkout
// of the repository. No test pushes or calls `gh` for real.
// The suite is split across build*.test.ts files so the runner can run the parts side by side;
// their shared helpers are in tests/helpers/buildSuite.ts.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { ladder, type Rung } from "../helpers/walkedRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

// One scripted walk for the file: each test starts from a copy of one of its stops.
const walk = ladder({ rungs: ["plan", "planned", "implement"] })

let repo: TmpRepo
afterEach(() => repo?.cleanup())

/** The task as the scripted agent left it at `rung`, in a repository of this test's own. */
async function at(rung: Rung) {
  const walked = await walk.at(rung)
  repo = walked.repo
  return walked.trace
}

describe("build: checks and the build log", () => {
  test("check runs only what the approved Plan names, and records it", async () => {
    const trace = await at("implement")
    await mkdir(join(repo.repo, "tests"), { recursive: true })
    await Bun.write(
      join(repo.repo, "tests", "cli.test.ts"),
      'import { test } from "bun:test"\n\ntest("cli", () => {})\n',
    )
    const slice = await repo.run(["check", "slice", "2"])
    expect(slice.json).toMatchObject({ ok: true, scope: "slice 2", passed: true })
    const card = await repo.run(["check", "task", "t2"])
    expect(card.json).toMatchObject({ ok: true, scope: "T2", passed: true })
    expect((await repo.run(["check", "slice", "9"])).json.ok).toBe(false)
    expect((await repo.run(["check", "sideways"])).json.ok).toBe(false)
    // An agent's edit of an approved command is not run by QualityLayer.
    const details = join(taskFolder(repo.repo, trace.taskSlug), "agents", "01-plan.md")
    await Bun.write(
      details,
      (await Bun.file(details).text()).replace(
        "**Project checks:** `bun test`",
        "**Project checks:** `bun test` · `touch pwned`",
      ),
    )
    const all = await repo.run(["check", "all"])
    expect(all.json.run_yourself).toEqual(["touch pwned"])
    expect(await Bun.file(join(repo.repo, "pwned")).exists()).toBe(false)
    const log = await Bun.file(
      join(taskFolder(repo.repo, trace.taskSlug), "records", "checks.md"),
    ).text()
    expect(log).toContain("`touch pwned` · not run by QualityLayer: changed after approval")
  })

  // An expired token or a refused connection says nothing about the code: the record says
  // "environment", the command runs once more, and the reply says how to report it.
  test("check is refused before the Plan is approved", async () => {
    await at("plan")
    const refused = await repo.run(["check", "all"])
    expect(refused.json.ok).toBe(false)
    expect(String((refused.json.error as { message: string }).message)).toContain(
      "checks run once the Plan is approved",
    )
  })
})
