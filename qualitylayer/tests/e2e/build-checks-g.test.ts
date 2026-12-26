// The second session: from `/ql implement <task>` to `shipped`, in the terminal, from any checkout
// of the repository. No test pushes or calls `gh` for real.
// The suite is split across build*.test.ts files so the runner can run the parts side by side;
// their shared helpers are in tests/helpers/buildSuite.ts.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { appendFile } from "node:fs/promises"
import { join } from "node:path"
import { replyInstructions } from "../helpers/brief.ts"
import { buildHelpers, readme, recordJudge, runtimeDir } from "../helpers/buildSuite.ts"
import { fillVerify, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"
import { ladder } from "../helpers/walkedRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

// One scripted walk for the file: each test starts from a copy of Verify's stop or its final approval, then
// does what it checks on its own copy.
const walk = ladder({ rungs: ["verify", "final"] })

let repo: TmpRepo
afterEach(() => repo.cleanup())

/** The task as the scripted agent left it at `rung`, in a repository of this test's own. */
async function at(rung: "verify" | "final") {
  const walked = await walk.at(rung)
  repo = walked.repo
  return walked.trace
}

const { assignJudge } = buildHelpers(() => repo)

describe("build: the judge's records and the build log", () => {
  test("a moved source after the judge is recorded as moved, keeps the verdicts and asks for a recheck", async () => {
    const trace = await at("verify")
    const dir = taskFolder(repo.repo, trace.taskSlug)
    const assigned = await assignJudge()
    const record = await recordJudge(repo, assigned)
    const written = await Bun.file(record).text()
    const originalBlock = written.slice(written.lastIndexOf("### Iteration 1")).trim()
    expect(originalBlock).toStartWith("### Iteration 1")
    await appendFile(join(repo.repo, "src", "main.ts"), "// touched while the judge worked\n")
    const reply = (await repo.run(["verify", "judge"])).json
    expect(reply).toMatchObject({
      ok: true,
      phase: "verify",
      then_do: "qualitylayer verify recheck",
    })
    expect(reply.moved).toMatchObject([{ iteration: 1, exercised: ["src/main.ts"], others: [] }])
    expect(await replyInstructions(reply)).toContain("verify recheck")
    // The note is the Implement agents' file's; the judge's record keeps only its iteration.
    const text = await Bun.file(join(dir, "agents", "02-implement.md")).text()
    expect(
      text.match(/^- verification round 1 .*1 file changed.*nothing you approved changes$/gm),
    ).toHaveLength(1)
    expect(dir).toContain(trace.taskSlug)
    expect((await repo.run(["verify", "recheck"])).json.phase).toBe("verify")
  })

  test("a verdict citing evidence that is not there is refused, and passes once it is", async () => {
    const trace = await at("verify")
    const dir = taskFolder(repo.repo, trace.taskSlug)
    const assigned = await assignJudge()
    const record = await recordJudge(repo, assigned)
    await Bun.write(
      record,
      (await Bun.file(record).text()).replace(
        "observed on the built binary — `evidence/it1-runtime.txt`",
        "observed on the built binary — `evidence/it1-oracle.txt`",
      ),
    )
    const refused = await repo.run(["verify", "judge"])
    expect(refused.json.phase).toBe("verify")
    expect((refused.json.errors as { rule: string }[]).map((e) => e.rule)).toEqual([
      "evidence-resolves",
    ])
    await Bun.write(join(dir, "evidence", "it1-oracle.txt"), "1.4.0\n")
    expect((await repo.run(["verify", "judge"])).json.phase).toBe("final")
  })

  test("a judge's evidence citations with line numbers resolve on the real CLI", async () => {
    await at("verify")
    const assigned = await assignJudge()
    const record = await recordJudge(repo, assigned)
    await Bun.write(
      record,
      (await Bun.file(record).text())
        .replace(
          "all steps as expected — `evidence/it1-runtime.txt`",
          "all steps as expected — `evidence/it1-runtime.txt:1`",
        )
        .replace(
          "observed on the built binary — `evidence/it1-runtime.txt`",
          "observed on the built binary — `evidence/it1-runtime.txt:1-2`",
        ),
    )
    const passed = await repo.run(["verify", "judge"])
    expect(passed.json.errors).toBeUndefined()
    expect(passed.json.phase).toBe("final")
  })

  test("a judge's absent-evidence statement is counted as an honest failure on the real CLI", async () => {
    const trace = await at("verify")
    const assigned = await assignJudge()
    const record = await recordJudge(repo, assigned, false)
    await Bun.write(
      record,
      (await Bun.file(record).text()).replace(
        "the flag prints nothing",
        "there are no `evidence/e2e/` records",
      ),
    )
    const failed = await repo.run(["verify", "judge"])
    expect(failed.json.errors).toBeUndefined()
    // A failed judgement stays in Verify, fixing its gaps.
    expect(failed.json.phase).toBe("verify")
    expect(failed.json.mode).toBe("fixing")
    expect(failed.json.helper).toBeUndefined()
    expect(failed.json.gaps).toBeDefined()
    expect((await readme(repo.repo, trace.taskSlug)).iterations).toBe("1")
  })

  test("an invalid judge record names the iteration and recovers without spending another run", async () => {
    const trace = await at("verify")
    const assigned = await assignJudge()
    const record = await recordJudge(repo, assigned)
    const valid = await Bun.file(record).text()
    await Bun.write(record, valid.replace("[PASS] dod T1:", "[USER] dod T1:"))
    const refused = await repo.run(["verify", "judge"])
    expect(refused.json.phase).toBe("verify")
    expect(refused.json.then_do).toBe("qualitylayer verify judge")
    expect(refused.json.errors).toContainEqual(
      expect.objectContaining({
        rule: "verdicts-complete",
        message: expect.stringContaining("[USER] dod T1"),
      }),
    )
    expect(refused.json.assignment).toBeUndefined()
    const runtime = await runtimeDir(repo, trace.taskSlug)
    expect((await Bun.file(join(runtime, "verification.json")).json()).id).toBe(assigned.assignment)
    expect((await readme(repo.repo, trace.taskSlug)).iterations).toBe("0")
    expect((await readme(repo.repo, trace.taskSlug)).judge_runs ?? "0").toBe("0")
    await Bun.write(record, valid)
    const passed = await repo.run(["verify", "judge"])
    expect(passed.json.phase).toBe("final")
    expect(passed.json.assignment).toBeUndefined()
    expect((await readme(repo.repo, trace.taskSlug)).iterations).toBe("1")
    expect((await Bun.file(join(runtime, "verification.json")).json()).id).toBe(assigned.assignment)
  })

  test("a judge record with another assignment asks for a new one on the real CLI", async () => {
    const trace = await at("verify")
    const assigned = await assignJudge()
    const record = await recordJudge(repo, assigned)
    await Bun.write(
      record,
      (await Bun.file(record).text()).replace(String(assigned.assignment), "another-assignment"),
    )
    const refused = await repo.run(["brief", "verify"])
    expect(refused.json.phase).toBe("verify")
    expect(refused.json.then_do).toBe("qualitylayer verify judge")
    expect((await readme(repo.repo, trace.taskSlug)).iterations).toBe("0")
    const again = (await repo.run(["verify", "judge"])).json
    expect(again.assignment).toBeString()
    const prefix = (await Bun.file(record).text()).split("### Iteration 1")[0]
    await Bun.write(record, prefix ?? "")
    await recordJudge(repo, again)
    expect((await repo.run(["verify", "judge"])).json.phase).toBe("final")
  })

  test("the final approval stays pending while its draft description is read and filled", async () => {
    const trace = await at("final")
    const final = trace.final.json
    expect(final.description as string).toContain('<!-- optional section "Why"')
    const opened = await repo.run(["gate", "open", "final"])
    expect(opened.json.ok, JSON.stringify(opened.json)).toBe(true)
    const gatePath = join(await runtimeDir(repo, trace.taskSlug), "gate.json")
    expect(await Bun.file(gatePath).json()).toMatchObject({ target: "final", decision: "pending" })
    expect((await readme(repo.repo, trace.taskSlug)).stage).toBe("verify")
    await fillVerify(final)
    expect((await repo.run(["gate", "open", "final"])).json.ok).toBe(true)
    expect(await Bun.file(gatePath).json()).toMatchObject({ target: "final", decision: "pending" })
    expect((await readme(repo.repo, trace.taskSlug)).stage).toBe("verify")
  })
})
