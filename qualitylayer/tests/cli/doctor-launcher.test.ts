// `qualitylayer doctor` shows what the launcher noted when an agent's hook could not reach the
// App, and an install (the repair) clears the note.

import { afterEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
afterEach(() => repo?.cleanup())

const note = (path: string) =>
  `${JSON.stringify({
    day: 20_370,
    at: 1_790_000_000,
    reason: "the QualityLayer App was not found",
    path,
    call: "hook activity",
  })}\n`

describe("doctor and the launcher's note", () => {
  test("doctor says when a hook could not reach the App, and says nothing without a note", async () => {
    repo = await tmpRepo()
    const quiet = await repo.run(["doctor"])
    expect(quiet.code).toBe(0)
    expect(quiet.stdout).not.toContain("hook from your agent")

    await Bun.write(
      join(repo.home, ".qualitylayer", "launcher-problem.json"),
      note("/Apps/qualitylayer-cli"),
    )
    const told = await repo.run(["doctor"])
    expect(told.code).toBe(0)
    expect(told.json.launcher).toMatchObject({ reason: "the QualityLayer App was not found" })
    expect(String(told.json.message)).toContain(
      "a hook from your agent could not reach QualityLayer",
    )
    expect(String(told.json.message)).toContain("/Apps/qualitylayer-cli")
  })

  test("an install repairs the install, so the note goes", async () => {
    repo = await tmpRepo()
    const file = join(repo.home, ".qualitylayer", "launcher-problem.json")
    await Bun.write(file, note("/Apps/qualitylayer-cli"))
    expect((await repo.run(["install", "--cli-only"])).code).toBe(0)
    expect(await Bun.file(file).exists()).toBe(false)
  })
})
