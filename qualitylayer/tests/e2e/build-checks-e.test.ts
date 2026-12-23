// The second session: from `/ql implement <task>` to `shipped`, in the terminal, from any checkout
// of the repository. No test pushes or calls `gh` for real.
// The suite is split across build*.test.ts files so the runner can run the parts side by side;
// their shared helpers are in tests/helpers/buildSuite.ts.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { buildHelpers } from "../helpers/buildSuite.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { ladder, type Rung } from "../helpers/walkedRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

// One scripted walk for the file: each test starts from a copy of one of its stops.
const walk = ladder({ rungs: ["planned", "implement", "verify"] })

let repo: TmpRepo
afterEach(() => repo.cleanup())

/** The task as the scripted agent left it at `rung`, in a repository of this test's own. */
async function at(rung: Rung) {
  const walked = await walk.at(rung)
  repo = walked.repo
  return walked.trace
}

const { assignJudge } = buildHelpers(() => repo)

describe("build: checks, the judge and the build log", () => {
  // The App's shell writes what it knows of updates to the home folder; a reply reads that file and
  // never the network.
  describe("a newer QualityLayer", () => {
    const newer = () =>
      Bun.write(
        join(repo.home, ".qualitylayer", "update.json"),
        JSON.stringify({ current: "1.0.0", available: "99.0.0", state: "ready", downloaded: true }),
      )

    test("is named once, with the advice to wait until the running helpers have reported", async () => {
      await at("verify")
      // The independent reviewer is running: the binary it calls must not be replaced under it.
      const assigned = await assignJudge()
      const { id } = assigned.helper as { id: string }
      expect((await repo.run(["progress", "judging the version flag", "--agent", id])).code).toBe(0)
      await newer()
      const reply = (await repo.run(["brief", "verify"])).json
      expect(reply.update_available).toEqual({ version: "99.0.0", safe_now: false })
      expect((await repo.run(["brief", "verify"])).json.update_available).toBeUndefined()
    })

    test("says upgrading is safe now when no helper runs", async () => {
      await at("implement")
      await newer()
      const reply = (await repo.run(["brief", "implement"])).json
      expect(reply.update_available).toEqual({ version: "99.0.0", safe_now: true })
      expect(String(reply.instructions)).toContain("safe now")
    })
  })

  describe("work staged before the build", () => {
    test("the first build reply preserves a large staged baseline without requesting a commit", async () => {
      const trace = await at("planned")
      for (let i = 1; i <= 25; i++) await Bun.write(join(repo.repo, "base", `f${i}.txt`), `${i}\n`)
      // A file a card names is staged too.
      await Bun.write(join(repo.repo, "src", "main.ts"), "console.log('base')\n")
      await repo.git(["add", "base", "src/main.ts"])

      const head = await repo.git(["rev-parse", "HEAD"])
      const staged = await repo.git(["diff", "--cached", "--binary"])
      const build = await runAgent(repo, "", { build: true, stopAt: "implement" })
      const first =
        build.steps.find((step) => step.command[0] === "build" && step.command[1] === "start")
          ?.result.json ?? build.final.json
      expect(first.phase).toBe("implement")
      // At `build start` the build session has not cut the cards yet, so no card names a file.
      expect(first.staged_before_build).toEqual({ files: 26, named_by_cards: [] })
      // A step text too long for the reply is handed as a brief file the reply names.
      const reply = String(first.instructions)
      const spilled = /\*\*Read `([^`]+\.md)` in full now:\*\*/.exec(reply)?.[1]
      const instructions = spilled === undefined ? reply : await Bun.file(spilled).text()
      expect(instructions).toContain("26 files are staged and not committed")
      expect(instructions).toContain("Leave the index unchanged")
      expect(instructions).not.toMatch(/git commit -m|commit them first/i)
      expect(await repo.git(["rev-parse", "HEAD"])).toEqual(head)
      expect(await repo.git(["diff", "--cached", "--binary"])).toEqual(staged)
      // It is said once, when the build starts.
      const again = (await repo.run(["brief", "implement", "--task", trace.taskSlug])).json
      expect(again.staged_before_build).toBeUndefined()
    })

    test("a few staged files no card names are left to the Baseline line", async () => {
      const trace = await at("planned")
      await Bun.write(join(repo.repo, "notes.txt"), "someone's note\n")
      await repo.git(["add", "notes.txt"])
      expect(trace.final.json.stop).toBe("implement")
      const first = (await runAgent(repo, "", { build: true, stopAt: "implement" })).final.json
      expect(first.phase).toBe("implement")
      expect(first.staged_before_build).toBeUndefined()
      expect(String(first.instructions)).not.toContain("are staged and not committed")
    })
  })
})
