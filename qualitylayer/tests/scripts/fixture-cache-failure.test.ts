import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { startCockpit } from "../helpers/cockpit.ts"
import { cachedRepo } from "../helpers/fixtureCache.ts"

test("failed cached setup cleans its owned server and repository and preserves the setup error", async () => {
  let root = ""
  let pid = 0
  const failure = new Error("synthetic cached setup failure")
  await expect(
    cachedRepo("failed-builder-cleanup", async (repo) => {
      root = repo.root
      const server = await startCockpit(repo)
      repo.onCleanup(server.killSync)
      pid = server.pid
      throw failure
    }),
  ).rejects.toBe(failure)
  expect(existsSync(root)).toBe(false)
  expect(pid).toBeGreaterThan(0)
  const alive = () => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  const until = Date.now() + 20_000
  while (alive() && Date.now() < until) await Bun.sleep(10)
  expect(alive()).toBe(false)
})
