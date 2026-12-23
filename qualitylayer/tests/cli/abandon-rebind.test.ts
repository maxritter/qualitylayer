import { afterEach, expect, test } from "bun:test"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
afterEach(() => repo?.cleanup())

test("task abandon and task archive release session binding so task start --from-plan succeeds in the same session (QL-52)", async () => {
  repo = await tmpRepo()
  const session = "33333333-aaaa-4bbb-8ccc-000000000052"
  const env = { COPILOT_CLI: "1", QUALITYLAYER_SESSION: session }
  Object.assign(repo.env, env)

  const first = await repo.run(
    ["task", "start", "initial feature to abandon", "--title", "First Feature", "--app"],
    { env },
  )
  expect(first.code).toBe(0)

  const abandoned = await repo.run(["task", "abandon"], { env })
  expect(abandoned.code).toBe(0)

  const planPath = join(repo.repo, "plan-to-adopt.md")
  writeFileSync(planPath, "# Second plan\n\nBuild the replacement feature cleanly.\n")
  const adopted = await repo.run(
    ["task", "start", "--from-plan", planPath, "--title", "Second Feature", "--app"],
    { env },
  )
  expect(adopted.code).toBe(0)
  expect((adopted.json as { task?: string }).task).toBeDefined()
  expect((adopted.json as { task?: string }).task).not.toBe((first.json as { task?: string }).task)
})
