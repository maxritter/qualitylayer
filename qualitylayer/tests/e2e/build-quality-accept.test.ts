// The second session: from `/ql implement <task>` to `shipped`, in the terminal, from any checkout
// of the repository. No test pushes or calls `gh` for real.
// The suite is split across build*.test.ts files so the runner can run the parts side by side;
// their shared helpers are in tests/helpers/buildSuite.ts.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { sectionText } from "../../src/core/docs/build-log.ts"
import { unmarked } from "../../src/core/mark.ts"
import { helperBrief } from "../helpers/brief.ts"
import { readme, runtimeDir } from "../helpers/buildSuite.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { carryOn, ladder } from "../helpers/walkedRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

// The scripted walks the tests start from, each paid for once and restored as a copy:
// `plain` is an ordinary task, `secure` a task whose Plan switched the security review on.
const plain = ladder({ rungs: ["plan", "verify"] })
const secure = ladder({ options: { overrides: ["+security"] }, rungs: ["implement"] })

let repo: TmpRepo
afterEach(() => repo?.cleanup())

describe("build: the security review", () => {
  /** What a verify reply asks of the agent, in a word. */
  const turn = (json: Record<string, unknown>): string => {
    if (Array.isArray(json.quality_step)) {
      return String(json.record_as).includes("re-check")
        ? "recheck"
        : (json.quality_step as string[]).join("+")
    }
    if (json.quality_step === "fix")
      return `fix ${(json.open_items as { id: string }[]).map((i) => i.id).join(",")}`
    return typeof json.assignment === "string" ? "judge" : "checks"
  }

  /** The task with the security review on, at the stop where its first helper is handed out. */
  async function atTheSecurityStep() {
    const walked = await secure.derive("security-step", "implement", {
      build: true,
      stopAt: "quality",
    })
    repo = walked.repo
    return walked.trace
  }

  test("a severe finding is fixed and checked again before the project checks and the reviewer", async () => {
    const start = await atTheSecurityStep()
    const trace = await carryOn(repo, start, { build: true, security: "severe" })
    const verify = trace.steps
      .filter((s) => s.command[0] !== "build")
      .map((s) => s.result.json)
      .filter((json) => json.phase === "verify")
    const turns = verify.map(turn).filter((t, i, all) => t !== all[i - 1])
    expect(turns).toEqual(["security", "fix S1", "recheck", "checks", "judge"])
    const recheck = await helperBrief(verify.find((json) => turn(json) === "recheck")?.helper)
    const findings = sectionText(unmarked(recheck), "Your findings")
    // Handed over as quoted data, and only the finding that was fixed.
    expect(findings).toMatch(
      /^Quoted:[^\n]*\n<qualitylayer-found-([a-f0-9]{16})>\n- S1\n<\/qualitylayer-found-\1>$/,
    )
    // The review reads the findings from the Verify record: the fixed one and the listed one.
    const verifyRecord = await Bun.file(
      String(verify.find((json) => typeof json.record_in === "string")?.record_in),
    ).text()
    expect(verifyRecord).toMatch(/### Security[\s\S]*the version line keeps a local path/)
    expect(verifyRecord).toContain("### Security re-check")
    expect(trace.final.json.done).toBe(true)
  })

  test("without a trust boundary there is no security review: the project checks and the reviewer come straight", async () => {
    const start = await plain.at("verify")
    repo = start.repo
    const trace = await carryOn(repo, start.trace, { build: true })
    const verify = trace.steps.map((s) => s.result.json).filter((json) => json.phase === "verify")
    expect(verify.map(turn).at(-1)).toBe("judge")
    expect(verify.map(turn)).not.toContain("security")
    expect(trace.steps.some((s) => s.result.json.quality_step !== undefined)).toBe(false)
  })

  test("the helper's brief holds the change to read", async () => {
    const trace = await atTheSecurityStep()
    const helper = trace.final.json.helper as { role: string; brief_file: string }
    expect(helper.role).toBe("security")
    expect(await helperBrief(helper)).toContain("git diff")
    expect(await helperBrief(helper)).toContain("':(exclude)docs/plans/**'")
    // The Security review is the only quality helper: no Polish helper beside it.
    expect(JSON.stringify(trace.final.json.helpers ?? [])).not.toContain("polish")
  })

  test("a helper the agent cannot start leaves the brief and its fallback in the instructions", async () => {
    repo = await tmpRepo()
    repo.env.CLAUDE_CODE_SESSION_ID = "test-session"
    await mkdir(join(repo.home, ".qualitylayer"), { recursive: true })
    await Bun.write(
      join(repo.home, ".qualitylayer", "config.json"),
      JSON.stringify({ models: { "claude-code": { helpers: "session" } } }),
    )
    const trace = await runAgent(repo, "add a --version flag", {
      build: true,
      stopAt: "quality",
      overrides: ["+security"],
    })
    expect(trace.final.json.helper).toBeUndefined()
    expect(trace.final.json.helpers).toBeUndefined()
  })
})

describe("build: open points are never accepted on the person's behalf", () => {
  /** An environment blocker opens a question and leaves verification unfinished. */
  const atTheExit = async () => {
    const walked = await plain.derive("exit", "verify", {
      build: true,
      verify: [false],
      environmentBlocker: "the fixture service is unreachable",
    })
    repo = walked.repo
    return walked.trace
  }

  /**
   * What the App's accept used to be: Verify no longer takes an accept from anyone. A failing point
   * turns into a pass only by a judgement that passes; the person's answer to the exit question
   * (amend, one more round, stop) is the only way on. So the route is gone, and calling it as the
   * old page did, with the launch token, is refused with a sentence that says to reload the App.
   */
  async function tryAcceptInCockpit(): Promise<number> {
    const cockpit = await startCockpit(repo)
    try {
      const id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id ?? "no-task"
      const bare = await fetch(`${cockpit.base}/api/tasks/${id}/accept`, {
        method: "POST",
        headers: { origin: cockpit.base },
      })
      expect(bare.status).toBe(401)
      const answered = await cockpit.api(`/api/tasks/${id}/accept`, {
        method: "POST",
        body: JSON.stringify({ reviewedDisclosure: { id: "not-shown", revision: "not-shown" } }),
      })
      return answered.status
    } finally {
      await cockpit.stop()
    }
  }

  test("a blocked build stays at Verify, and the App's accept is refused", async () => {
    const trace = await atTheExit()
    expect(trace.final.json.phase).toBe("verify")
    expect(trace.final.json.exit).toMatchObject({ reason: "environment" })
    expect(trace.final.json.question).toBeDefined()
    expect(await tryAcceptInCockpit()).toBe(400)
    const reply = await repo.run(["brief", "verify"])
    expect(reply.json.phase).toBe("verify")
    expect(reply.json.accepted_open_items).toBeUndefined()
    expect((await readme(repo.repo, trace.taskSlug)).stage).toBe("verify")
    // The review has not opened, so there is no pull request text to approve.
    const gate = Bun.file(join(await runtimeDir(repo, trace.taskSlug), "gate.json"))
    expect((await gate.exists()) ? (await gate.json()).target : null).not.toBe("final")
  }, 180_000)

  test("a commit after the exit does not move the task out of Verify", async () => {
    const trace = await atTheExit()
    await Bun.write(join(repo.repo, "src", "after.ts"), "export const after = true\n")
    await repo.git(["add", "--", "src/after.ts"])
    await repo.git(["commit", "--quiet", "-m", "after the exit"])
    expect((await repo.run(["brief", "verify"])).json.phase).toBe("verify")
    expect((await readme(repo.repo, trace.taskSlug)).stage).toBe("verify")
  }, 180_000)

  test("accepting is refused while nothing is open", async () => {
    repo = (await plain.at("plan")).repo
    expect(await tryAcceptInCockpit()).toBe(400)
  })
})
