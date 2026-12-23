// The command was `qualitylayer design …`. It is not an alias: it runs nothing and says in one line
// what to run, so an agent working from old instructions corrects itself.

import { afterEach, beforeAll, expect, test } from "bun:test"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
beforeAll(async () => {
  await ensureBuilt()
})
afterEach(() => {
  repo?.cleanup()
})

test("`design` is refused with one line naming the artifact command, and nothing runs", async () => {
  repo = await tmpRepo()
  const result = await repo.run(["design", "new", "settings", "--purpose", "The settings page"])
  expect(result.code).not.toBe(0)
  expect(result.json).toEqual({
    ok: false,
    error: {
      code: "bad_args",
      message:
        '"design" is now "artifact": run qualitylayer artifact new settings --purpose The settings page',
    },
  })
  expect(await Bun.file(`${repo.repo}/docs/artifacts/settings.html`).exists()).toBe(false)
  // Bare, it lists its own commands for structured designs.
  const bare = await repo.run(["design"])
  expect(bare.code).toBe(0)
  expect(String(bare.json.usage)).toContain("qualitylayer design <init|")
})
