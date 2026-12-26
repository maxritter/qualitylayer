// The second session: from `/ql implement <task>` to `shipped`, in the terminal, from any checkout
// of the repository. No test pushes or calls `gh` for real.
// The suite is split across build*.test.ts files so the runner can run the parts side by side;
// their shared helpers are in tests/helpers/buildSuite.ts.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { helperBrief } from "../helpers/brief.ts"
import { buildHelpers, readme, recordJudge, runtimeDir } from "../helpers/buildSuite.ts"
import { approveInCockpit } from "../helpers/cockpit.ts"
import { cardsOfSlices } from "../helpers/fixtures.ts"
import { commandArgs, fillVerify, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { carryOn, ladder } from "../helpers/walkedRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

// One scripted walk for the tests that start from Verify's or Review's stop; each does what it
// checks on a copy of its own.
const walk = ladder({ rungs: ["planned", "verify", "final"] })

let repo: TmpRepo
afterEach(() => repo.cleanup())

/**
 * The build as far as its cards: from the approved Plan's stop, a build session writes `cards` and
 * the build opens. Planning is the same for every set of cards, so it is walked once for the file.
 */
async function implementing(cards: string) {
  const planned = await walk.at("planned")
  repo = planned.repo
  return carryOn(repo, planned.trace, { build: true, stopAt: "implement", cards })
}

/** The task as the scripted agent left it at `rung`, in a repository of this test's own. */
async function at(rung: "verify" | "final") {
  const walked = await walk.at(rung)
  repo = walked.repo
  return walked.trace
}

const { assignJudge } = buildHelpers(() => repo)

describe("build: checks, the judge and the build log", () => {
  describe("a slice check that fails", () => {
    test("comes back as a gap the session fixes itself, with no helper handed out", async () => {
      const outline = cardsOfSlices([
        { files: ["src/slice-1.ts", "tests/a.test.ts"] },
        {},
        {},
      ]).replace(
        "**Validation:** automated: `bun test` · manual: none",
        "**Validation:** automated: `sh check-1.sh` · manual: none",
      )
      const trace = await implementing(outline)
      await Bun.write(
        join(repo.repo, "check-1.sh"),
        'test -f ok.flag || { echo "FAIL  tests/a.test.ts  (0 pass, 1 fail)"; exit 1; }\n',
      )
      const path = join(taskFolder(repo.repo, trace.taskSlug), "agents/02-implement.md")
      await Bun.write(path, (await Bun.file(path).text()).replace("- [ ] T1 ", "- [x] T1 "))
      expect((await repo.run(["check", "slice", "1"])).json.passed).toBe(false)
      const reply = (await repo.run(["brief", "implement"])).json
      expect(reply.phase).toBe("implement")
      expect(reply.helper).toBeUndefined()
      expect(reply.helpers).toBeUndefined()
      expect(reply.gaps).toBeDefined()
      expect(JSON.stringify(reply.gaps)).toContain("slice 1")
      // The session fixes it; the check passes and the gap is gone.
      await Bun.write(join(repo.repo, "ok.flag"), "")
      expect((await repo.run(["check", "slice", "1"])).json.passed).toBe(true)
      expect((await repo.run(["brief", "implement"])).json.gaps).toBeUndefined()
    })
  })

  describe("a slice's command that its card no longer names", () => {
    /** A one-slice build whose every box is ticked and whose Validation `sh check-1.sh` failed. */
    async function redThenEdited() {
      const cards = cardsOfSlices([{ files: ["src/slice-1.ts"] }]).replace(
        "**Validation:** automated: `bun test` · manual: none",
        "**Validation:** automated: `sh check-1.sh` · manual: none",
      )
      const trace = await implementing(cards)
      await Bun.write(join(repo.repo, "check-1.sh"), 'echo "boom"; exit 1\n')
      await Bun.write(join(repo.repo, "check-2.sh"), "exit 0\n")
      const path = join(taskFolder(repo.repo, trace.taskSlug), "agents/02-implement.md")
      await Bun.write(path, (await Bun.file(path).text()).replace("- [ ] T1 ", "- [x] T1 "))
      expect((await repo.run(["check", "slice", "1"])).json.passed).toBe(false)
      // The command was wrong: the slice's card names another one, which passes. A card is edited
      // in place; only the Plan is amended.
      await Bun.write(
        path,
        (await Bun.file(path).text()).replace("`sh check-1.sh`", "`sh check-2.sh`"),
      )
      expect((await repo.run(["check", "slice", "1"])).json.passed).toBe(true)
      return { path }
    }

    test("its old red record no longer holds the slice: the build moves on", async () => {
      await redThenEdited()
      const reply = (await repo.run(["brief", "implement"])).json
      expect(reply.gaps).toBeUndefined()
      expect(reply.quality_step).toBeUndefined()
      expect(reply.helper).toBeUndefined()
      // The build proves the Plan's steps itself, and Implement hands over to Verify.
      for (const step of ["A1", "A2"])
        expect((await repo.run(["check", "step", step, "--", "true"])).json.ok).toBe(true)
      const done = (await repo.run(["build", "done"])).json
      expect(done.ok, JSON.stringify(done)).toBe(true)
      expect(done.phase).not.toBe("implement")
    })
  })

  // Claude Code's Agent tool takes the model and effort as parameters: the reply names both.
  test("in Claude Code, the reply passes the judge's effort to the Agent tool", async () => {
    await at("verify")
    const selected = (await repo.run(["brief", "verify"])).json
    expect(selected.command).toBe("qualitylayer verify --json")
    expect((await repo.run(commandArgs(String(selected.command)))).json.ok).toBe(true)
    const assigned = (
      await repo.run(["verify", "judge"], { env: { CLAUDE_CODE_SESSION_ID: "s-effort" } })
    ).json
    const helper = assigned.helper as { brief_file: string; effort: string }
    expect(helper.effort).toBe("high")
    expect(typeof helper.brief_file).toBe("string")
  })

  test("verify hands the judge a brief with the documents and the iteration it records", async () => {
    const trace = await at("verify")
    expect(trace.final.json.helper).toBeUndefined()
    expect(trace.final.json.then_do).toBe("qualitylayer verify judge")
    const assigned = await assignJudge()
    const helper = assigned.helper as {
      role: string
      brief_file: string
      fallback: string
      effort: string
    }
    expect(helper.role).toBe("judge")
    expect(helper.effort).toBe("high")
    const brief = await helperBrief(helper)
    expect(brief).toContain("### Iteration 1")
    expect(brief).toContain("02-implement.md")
    expect(brief).toContain("01-plan.md")
    expect(helper.fallback).toContain("**Judge:** build session")
    expect(brief).toContain("03-verify.md")
    expect(String(assigned.record_in).endsWith("03-verify.md")).toBe(true)
    expect(String(assigned.evidence).endsWith(join(trace.taskSlug, "evidence"))).toBe(true)
  })

  test("`verify judge` on a judge's unread verdicts reads them and assigns no second judge", async () => {
    const trace = await at("verify")
    const assigned = await assignJudge()
    await recordJudge(repo, assigned, false)
    const read = (await repo.run(["verify", "judge"])).json
    expect(read.assignment).toBeUndefined()
    // A failed judgement keeps the task in Verify, fixing its gaps.
    expect(read.phase).toBe("verify")
    expect(read.mode).toBe("fixing")
    expect(read.helper).toBeUndefined()
    expect(read.gaps).toBeDefined()
    const record = await readme(repo.repo, trace.taskSlug)
    expect(record.stage).toBe("verify")
    expect(record.judge_runs ?? "1").toBe("1")
  })

  test("verdicts recorded before a Plan amendment still count: the failed judge hands the session its gaps to fix", async () => {
    const trace = await at("verify")
    const assigned = await assignJudge()
    await recordJudge(repo, assigned, false)
    const plan = join(taskFolder(repo.repo, trace.taskSlug), "01-plan.md")
    await Bun.write(
      plan,
      `${(await Bun.file(plan).text()).trimEnd()}\n\nAmended after the judge.\n`,
    )
    const amended = await repo.run(["plan", "amend", "--by", "agent", "--note", "a missed spot"])
    expect(amended.json.ok).toBe(true)
    // A Plan that moved after the judge ruled does not void the verdicts.
    const again = (await repo.run(["verify", "judge"])).json
    expect(again.ok).toBe(true)
    expect(again.phase).toBe("verify")
    expect(again.mode).toBe("fixing")
    expect(again.helper).toBeUndefined()
    expect(again.gaps).toBeDefined()
  })

  test("the review keeps a pending human decision while the same built code is staged then recommitted", async () => {
    const trace = await at("final")
    await fillVerify(trace.final.json)
    // The build's commits undone, its code left staged: what an agent that never committed leaves.
    await repo.git(["reset", "--soft", String((await readme(repo.repo, trace.taskSlug)).base)])
    expect(await repo.git(["diff", "--cached", "--name-only"])).toContain("src/main.ts")
    const opened = (await repo.run(["gate", "open", "final"])).json
    expect(opened.ok, JSON.stringify(opened)).toBe(true)
    const gatePath = join(await runtimeDir(repo, trace.taskSlug), "gate.json")
    expect(await Bun.file(gatePath).json()).toMatchObject({ target: "final", decision: "pending" })
    expect((await readme(repo.repo, trace.taskSlug)).stage).toBe("verify")
    // Recommit the same built code without recording a human decision.
    await repo.git(["commit", "--quiet", "-m", "build: the version flag"])
    const committed = (await repo.run(["gate", "open", "final"])).json
    expect(committed.ok, JSON.stringify(committed)).toBe(true)
    expect(await Bun.file(gatePath).json()).toMatchObject({ target: "final", decision: "pending" })
    expect((await readme(repo.repo, trace.taskSlug)).stage).toBe("verify")
  })

  test("a final approval stands when the reviewed papers changed after the review opened", async () => {
    const trace = await at("final")
    await fillVerify(trace.final.json)
    expect((await repo.run(["gate", "open", "final"])).json.ok).toBe(true)
    const review = descriptionFile(trace.final.json)
    const before = await Bun.file(review).text()
    await Bun.write(review, `${before.trimEnd()}\n\nThe scripted run printed it twice.\n`)
    expect(await Bun.file(review).text()).not.toBe(before)
    await approveInCockpit(repo)
    const after = (await repo.run(["wait", "--for", "approval"])).json
    expect(after.assignment).toBeUndefined()
    expect((await readme(repo.repo, trace.taskSlug)).stage).toBe("shipped")
  })
})

/** The description file the final reply names; a missing one fails here instead of writing "./undefined". */
function descriptionFile(json: Record<string, unknown>): string {
  const file = json.description_file
  if (typeof file !== "string") throw new Error("the final reply named no description_file")
  return file
}
