import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { validateCmd } from "../../src/cli/commands/validate.ts"
import type { FiledHelper as Helper } from "../../src/core/briefs.ts"
import { writeConfig } from "../../src/core/config.ts"
import { appendToSection, parseBuildLog, readBuildRecord } from "../../src/core/docs/build-log.ts"
import type { JudgeShare } from "../../src/core/docs/rules/judge-shares.ts"
import { verdictsComplete } from "../../src/core/docs/rules/verify-rules.ts"
import { amendPlan } from "../../src/core/gate/amend.ts"
import { resolveComments } from "../../src/core/gate/comments.ts"
import { open, readGate, record, wait } from "../../src/core/gate/gate.ts"
import { reportProgress } from "../../src/core/helpers.ts"
import { verifyBrief } from "../../src/core/next/verify.ts"
import { shipVerb, verifyVerbCmd } from "../../src/core/next.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { quotedBlock } from "../../src/core/quoted.ts"
import { reviewOf } from "../../src/core/review/detail.ts"
import { shipStatePath } from "../../src/core/ship/closing-record.ts"
import { resolveTask } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import type { Ctx } from "../../src/ctx.ts"
import { helperBrief, replyInstructions } from "../helpers/brief.ts"
import { parseCards as parseAuthored } from "../helpers/cardFiles.ts"
import { FIXTURE_CARDS, iterationBlock } from "../helpers/fixtures.ts"
import { bigCards as bigOutline, partBlock } from "../helpers/judgeShares.ts"
import {
  verifyFixture as fixture,
  proveSteps,
  writeAgentVerify as writeAgentReview,
} from "../helpers/verifyFixture.ts"

const BUILD = "agents/02-implement.md"
const VERIFY = "agents/03-verify.md"

/** Verify's reply as it stands (`brief verify`'s payload), for the task this session works on. */
async function verifyNow(ctx: Ctx) {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  const task = await resolveTask(ctx, repo.data)
  if (task === null) throw new Error("no task")
  return verifyBrief(ctx, task)
}

const modeOf = async (f: {
  ctx: Ctx
  reload: () => Promise<Parameters<typeof readVerifyMode>[1]>
}) => readVerifyMode(f.ctx, await f.reload())

describe("verification contracts", () => {
  test("a Verify fixing round reassigns the judge without a full-suite run first", async () => {
    const f = await fixture()
    await f.judge(false)
    await verifyVerbCmd(f.ctx, "fix")
    f.commitCode()
    const assigned = await verifyVerbCmd(f.ctx, "judge")
    expect(assigned.ok && assigned.data.assignment).toBeString()
  })

  test("Independent review off cannot open the person's review using a pre-fix suite", async () => {
    const f = await fixture()
    await writeConfig(f.ctx, { independentReview: { enabled: false } })
    f.changeCode()
    const refused = await verifyNow(f.ctx)
    expect(refused.ok && refused.data.phase).toBe("verify")
    expect(refused.ok && refused.data.command).toBe("qualitylayer verify --json")
    expect((await f.reload()).stage).toBe("verify")
    await f.recordChecks()
    await proveSteps(f)
    const reviewed = await verifyVerbCmd(f.ctx, "judge")
    expect(reviewed.ok && reviewed.data.phase).toBe("final")
  })
  test("blank passing evidence is a verification error", () => {
    const empty = iterationBlock(1, true).replace(/^(- \[PASS\] [^:\n]+:).*$/gm, "$1")
    const iteration = parseBuildLog(`## Verification\n${empty}`).verification[0]
    if (!iteration) throw new Error("iteration missing")
    expect(verdictsComplete(parseAuthored(FIXTURE_CARDS), iteration).length).toBeGreaterThan(0)
  })

  test("a passing log without a current assignment cannot advance", async () => {
    const { ctx, task } = await fixture()
    await ctx.fs.writeFile(
      join(task.dir, VERIFY),
      appendToSection(
        await ctx.fs.readFile(join(task.dir, VERIFY)),
        "Verification",
        iterationBlock(1, true),
      ),
    )
    const reply = await verifyNow(ctx)
    expect(reply.ok && reply.data.phase).toBe("verify")
  })

  test("the judge's round lands in agents/03-verify.md, and a rerun of it replaces its iteration there", async () => {
    const f = await fixture()
    const assigned = await f.judge(false, false)
    const path = String(assigned.ok && assigned.data.record_in)
    expect(path).toBe(join(f.task.dir, VERIFY))
    const failed = await f.ctx.fs.readFile(path)
    expect(failed).toContain("**Result:** fail")
    await f.ctx.fs.writeFile(
      path,
      failed
        .replace("- [MISSING] dod T2: the flag prints nothing", "- [PASS] dod T2: observed")
        .replace("**Result:** fail", "**Result:** pass"),
    )
    const record = await readBuildRecord(f.ctx, f.task)
    expect(record.verification.map((i) => [i.n, i.result])).toEqual([[1, "pass"]])
    expect(await f.ctx.fs.readFile(join(f.task.dir, BUILD))).not.toContain("### Iteration")
    const reply = await verifyNow(f.ctx)
    expect(reply.ok && reply.data.phase).toBe("final")
  })

  test("the checks precede the fresh judge assignment", async () => {
    const { ctx } = await fixture()
    const reply = await verifyNow(ctx)
    expect(reply.ok && reply.data.helper).toBeUndefined()
    expect(reply.ok && reply.data.then_do).toBe("qualitylayer verify judge")
    const assigned = await verifyVerbCmd(ctx, "judge")
    expect(assigned.ok && assigned.data.helper).toMatchObject({
      role: "judge",
      when: "start",
      effort: "high",
    })
  })

  test("an invalid iteration names its judge and stays uncounted until its block is corrected", async () => {
    const f = await fixture()
    const assigned = await f.judge(true, false)
    if (!assigned.ok) throw new Error(assigned.error.message)
    const path = String(assigned.data.record_in)
    const valid = await f.ctx.fs.readFile(path)
    await f.ctx.fs.writeFile(path, valid.replace("[PASS] dod T1:", "[USER] dod T1:"))
    const refused = await verifyVerbCmd(f.ctx, "judge")
    if (!refused.ok) throw new Error(refused.error.message)
    expect(refused.data.errors).toEqual([expect.objectContaining({ rule: "verdicts-complete" })])
    expect(refused.data.then_do).toBe("qualitylayer verify judge")
    expect((await f.reload()).iterations).toBe(0)
    expect((await f.rounds()).judgeRuns).toBe(0)
    await f.ctx.fs.writeFile(path, valid)
    expect((await verifyNow(f.ctx)).ok).toBe(true)
    expect(await modeOf(f)).toBe("yours")
  })

  test("proof receipts use the cited file without its line suffix or an absent path", async () => {
    const f = await fixture()
    const assigned = await f.judge(true, false)
    if (!assigned.ok) throw new Error(assigned.error.message)
    const path = String(assigned.data.record_in)
    const record = await f.ctx.fs.readFile(path)
    await f.ctx.fs.writeFile(
      path,
      record.replaceAll("— `evidence/it1-runtime.txt`", "— `evidence/it1-runtime.txt:1-2`") +
        "\n- [NOTE] review: there are no `evidence/e2e/` records\n",
    )
    const passed = await verifyNow(f.ctx)
    expect(passed.ok && passed.data.phase).toBe("final")
    const receipt = JSON.parse(
      await f.ctx.fs.readFile(join(f.task.runtimeDir, "verification.json")),
    )
    expect(Object.keys(receipt.proof)).toEqual(["evidence/it1-runtime.txt"])
    expect(receipt.proof["evidence/it1-runtime.txt"]).not.toBe("missing")
    const task = await f.reload()
    const review = await reviewOf(f.ctx, task, await readBuildRecord(f.ctx, task), [
      "it1-runtime.txt",
    ])
    expect(review?.tiles.find((t) => t.key === "acceptance")?.lines[0]?.evidence).toEqual([
      "it1-runtime.txt",
    ])
    expect(review?.proofs.map((p) => p.file)).toContain("it1-runtime.txt")
  })

  test("a record with another assignment asks for a new assignment before its judge replaces it", async () => {
    const f = await fixture()
    const assigned = await f.judge(true, false)
    if (!assigned.ok) throw new Error(assigned.error.message)
    const path = String(assigned.data.record_in)
    const helpers = (assigned.data.helpers ??
      (assigned.data.helper ? [assigned.data.helper] : [])) as { id?: string; role?: string }[]
    for (const helper of helpers) {
      if (helper.role !== "judge" || typeof helper.id !== "string") continue
      if ((await reportProgress(f.ctx, helper.id, "done")) === false)
        throw new Error("Advertised fixture judge completion was refused")
    }
    await f.ctx.fs.writeFile(
      path,
      (await f.ctx.fs.readFile(path)).replace(
        String(assigned.data.assignment),
        "another-assignment",
      ),
    )
    const refused = await verifyNow(f.ctx)
    if (!refused.ok) throw new Error(refused.error.message)
    expect(refused.data.then_do).toBe("qualitylayer verify judge")
    expect(refused.data.errors).toContainEqual(
      expect.objectContaining({ rule: "verification-assignment" }),
    )
    expect((await f.reload()).iterations).toBe(0)
    const reassigned = await verifyVerbCmd(f.ctx, "judge")
    expect(reassigned.ok && reassigned.data.assignment).toBeString()
  })

  test("an uncommitted source edit returns a passed build to Verify", async () => {
    const f = await fixture()
    const passed = await f.judge()
    expect(passed.ok && passed.data.phase).toBe("final")
    f.changeCode()
    const edited = await verifyNow(f.ctx)
    expect(edited.ok && edited.data.phase).toBe("verify")
    expect((await f.reload()).stage).toBe("verify")
    f.commitCode()
    const committed = await verifyNow(f.ctx)
    expect(committed.ok && committed.data.phase).toBe("verify")
    expect((await f.reload()).stage).toBe("verify")
  })

  test("editing the captured proof after a pass keeps the verdict", async () => {
    const f = await fixture()
    await f.judge()
    const proof = join(f.task.dir, "evidence", "it1-runtime.txt")
    const captured = await f.ctx.fs.readFile(proof)
    await f.ctx.fs.writeFile(proof, `${captured.replaceAll("\n", "  \r\n")}\n\n`)
    const tidied = await verifyNow(f.ctx)
    expect(tidied.ok && tidied.data.phase).toBe("final")
    await f.ctx.fs.writeFile(proof, captured.replace("1.0.0", "0.9.0"))
    const edited = await verifyNow(f.ctx)
    expect(edited.ok && edited.data.phase).toBe("final")
  })

  test("a correction asked for in the person's review returns through verification", async () => {
    const f = await fixture()
    await f.judge()
    await writeAgentReview(f)
    const reviewing = await f.reload()
    expect((await open(f.ctx, reviewing, "final")).ok).toBe(true)
    await record(f.ctx, reviewing, "changes", { remark: "Correct the output" })
    await wait(f.ctx, reviewing)
    f.commitCode()
    await resolveComments(f.ctx, reviewing, ["all"])
    const reply = await verifyNow(f.ctx)
    expect(reply.ok && reply.data.phase).toBe("verify")
  })
  test("final approval closes without a workflow-document commit and stays approved on continuation", async () => {
    const f = await fixture()
    await f.judge()
    await writeAgentReview(f)
    const reviewing = await f.reload()
    const beforeClosing = f.gitCalls.length
    f.rejectCommit(true)
    expect((await open(f.ctx, reviewing, "final")).ok).toBe(true)
    expect((await record(f.ctx, reviewing, "approved")).ok).toBe(true)
    const approved = await readGate(f.ctx, reviewing)
    if (approved === null) throw new Error("Final approval was not recorded")
    expect(approved.decision).toBe("approved")
    const closed = await wait(f.ctx, reviewing)
    expect(closed.ok && closed.data.decision).toBe("approved")
    expect((await f.reload()).stage).toBe("shipped")
    const published = JSON.parse(await f.ctx.fs.readFile(shipStatePath(reviewing)))
    expect(published.closing.status).toBe("verified")
    expect(await readGate(f.ctx, reviewing)).toMatchObject({ ...approved, settled: true })
    expect(f.gitCalls.slice(beforeClosing).filter((args) => args[0] === "commit")).toEqual([])

    // The session goes on with the shipped task it names: `ship` again finds it done.
    const named: Ctx = {
      ...f.ctx,
      env: {
        cwd: f.ctx.env.cwd,
        get: (name) => (name === "QUALITYLAYER_TASK" ? reviewing.slug : f.ctx.env.get(name)),
      },
    }
    const continued = await shipVerb(named)
    expect(continued.ok && continued.data.done).toBe(true)
    expect((await f.reload()).stage).toBe("shipped")
    expect(await readGate(f.ctx, reviewing)).toMatchObject({ ...approved, settled: true })
    expect(JSON.parse(await f.ctx.fs.readFile(shipStatePath(reviewing))).closing).toEqual(
      published.closing,
    )
    expect(f.gitCalls.slice(beforeClosing).filter((args) => args[0] === "commit")).toEqual([])
  })

  test("successful review rounds do not consume the judge budget", async () => {
    const f = await fixture()
    for (let n = 0; n < 3; n++) {
      expect((await f.judge()).ok).toBe(true)
      // A commit after the pass: the agent's recheck hands out the next reviewer.
      f.commitCode()
      await verifyVerbCmd(f.ctx, "recheck")
    }
    const failed = await f.judge(false)
    expect(failed.ok && failed.data.mode).toBe("fixing")
    expect((await f.reload()).iterations).toBe(4)
  })

  test("a failed judge's gaps go back to the build session, which fixes them itself", async () => {
    const f = await fixture()
    const failed = await f.judge(false)
    expect(failed.ok && failed.data.mode).toBe("fixing")
    expect(failed.ok && failed.data.helper).toBeUndefined()
    expect(failed.ok && failed.data.gaps).toEqual([
      { source: "judge MISSING", subject: "dod T2", text: quotedBlock("the flag prints nothing") },
    ])
  })

  test("a second failed judge run is the second fix round: the gaps go back to the build", async () => {
    const f = await fixture()
    const first = await f.judge(false)
    expect(first.ok && first.data.mode).toBe("fixing")
    await verifyVerbCmd(f.ctx, "fix")
    f.commitCode()
    const second = await f.judge(false)
    expect(second.ok && second.data.mode).toBe("fixing")
    expect(second.ok && second.data.gaps).toEqual([
      { source: "judge MISSING", subject: "dod T2", text: quotedBlock("the flag prints nothing") },
    ])
    expect(await f.rounds()).toMatchObject({ judgeRuns: 2, done: 1 })
    const task = await f.reload()
    expect(task.stage).toBe("verify")
    expect(await modeOf(f)).toBe("fixing")
    expect(task.iterations).toBe(2)
  })

  test("a NOTE is reported, not failed: the build passes and the notes reach the final approval", async () => {
    const f = await fixture()
    const assigned = await f.judge(true, false)
    const path = String(assigned.ok && assigned.data.record_in)
    await f.ctx.fs.writeFile(
      path,
      (await f.ctx.fs.readFile(path)).replace(
        "- [PASS] review: no secrets, no swallowed errors; docs: no doc impact",
        "- [PASS] review: no secrets, no swallowed errors; docs: no doc impact\n- [NOTE] review: the popover has no accessible name",
      ),
    )
    const reply = await verifyNow(f.ctx)
    expect(reply.ok && reply.data.phase).toBe("final")
    expect(reply.ok && reply.data.judge_notes).toEqual([
      {
        verdict: "NOTE",
        kind: "review",
        subject: "",
        text: quotedBlock("the popover has no accessible name"),
      },
    ])
  })

  test("a second judge run after a failed round is iteration 2 and can pass the build", async () => {
    const f = await fixture()
    const first = await verifyVerbCmd(f.ctx, "judge")
    const brief = async (reply: typeof first) =>
      reply.ok ? helperBrief(reply.data.helper, f.ctx) : ""
    expect(await brief(first)).toContain("`git diff 'base..head' -- . ':(exclude)docs/plans/**'`")
    await f.judge(false)
    await verifyVerbCmd(f.ctx, "fix")
    f.commitCode()
    await f.recordChecks()
    const again = await verifyVerbCmd(f.ctx, "judge")
    expect(again.ok && again.data.iteration).toBe(2)
    const passed = await f.judge(true)
    expect(passed.ok && passed.data.phase).toBe("final")
  })

  // H-judge: a repeated `verify judge` must not start a second reviewer over the first. Whether the
  // first is at work is read off what it reported, not off a clock.
  test("verify judge again, while its judge is at work on unchanged code, hands out no second assignment", async () => {
    const f = await fixture()
    const receipt = async () =>
      JSON.parse(await f.ctx.fs.readFile(join(f.task.runtimeDir, "verification.json"))).id
    const first = await verifyVerbCmd(f.ctx, "judge")
    if (!first.ok) throw Error(first.error.message)
    const helper = (first.data.helper as Helper).id as string
    expect(await receipt()).toBe(first.data.assignment)
    // The judge reports a line: it is at work.
    expect(await reportProgress(f.ctx, helper, "reading the diff")).toBe(true)
    for (const _ of [1, 2]) {
      const again = await verifyVerbCmd(f.ctx, "judge")
      if (!again.ok) throw Error(again.error.message)
      expect(again.data.assignment).toBe(first.data.assignment)
      expect(again.data.helper).toBeUndefined()
      expect(again.data.helpers).toBeUndefined()
      expect(again.data.then_do).toBe("qualitylayer verify judge")
      expect(String(again.data.instructions)).toContain(
        `qualitylayer progress done --agent ${helper}`,
      )
      expect(await receipt()).toBe(first.data.assignment)
    }
    // The agent's own move for a judge that died: it says the helper ended, and gets a new one.
    expect(await reportProgress(f.ctx, helper, "done")).toBe(true)
    const replaced = await verifyVerbCmd(f.ctx, "judge")
    if (!replaced.ok) throw Error(replaced.error.message)
    expect(replaced.data.assignment).not.toBe(first.data.assignment)
    expect((replaced.data.helper as Helper).role).toBe("judge")
  })

  // A real Verify round (Machines, 10 November 2026): the judge of the second round died, and the
  // brief handed out in its place had lost "This is the next run" and the lines of the first round
  // that did not pass. A brief handed out again for the same round carries what the first carried,
  // and the reply and the brief name one assignment.
  test("a judge handed out again for the same round gets the same brief: the recheck, the lines that did not pass, one assignment", async () => {
    const f = await fixture()
    await f.judge(false)
    await verifyVerbCmd(f.ctx, "fix")
    f.commitCode()
    await f.recordChecks()
    const first = await verifyVerbCmd(f.ctx, "judge")
    if (!first.ok) throw Error(first.error.message)
    const brief = async (reply: typeof first) =>
      reply.ok ? helperBrief(reply.data.helper, f.ctx) : ""
    const carries = (text: string) => ({
      nextRun: text.includes("## This is a recheck"),
      failedLines: text.includes("## Iteration 1: the lines that did not pass"),
      missing: text.includes("- [MISSING] dod T2: the flag prints nothing"),
    })
    const all = { nextRun: true, failedLines: true, missing: true }
    expect(carries(await brief(first))).toEqual(all)
    expect(await brief(first)).toContain(`**Assignment:** ${first.data.assignment}`)
    // That judge's helper ends without a record (a judge not reporting yet counts as at work and
    // is never replaced, plan §3.7). `verify judge` hands out another for the same round.
    await reportProgress(f.ctx, (first.data.helper as Helper).id as string, "done")
    const again = await verifyVerbCmd(f.ctx, "judge")
    if (!again.ok) throw Error(again.error.message)
    expect(again.data.iteration).toBe(2)
    expect(again.data.assignment).not.toBe(first.data.assignment)
    expect(carries(await brief(again))).toEqual(all)
    expect(await brief(again)).toContain(`**Assignment:** ${again.data.assignment}`)
    expect(await brief(again)).not.toContain(String(first.data.assignment))
    // And a third time, after one that reported and was said to have ended.
    const helper = (again.data.helper as Helper).id as string
    await reportProgress(f.ctx, helper, "reading the diff")
    await reportProgress(f.ctx, helper, "done")
    const third = await verifyVerbCmd(f.ctx, "judge")
    if (!third.ok) throw Error(third.error.message)
    expect(carries(await brief(third))).toEqual(all)
    expect(await brief(third)).toContain(`**Assignment:** ${third.data.assignment}`)
    const receipt = JSON.parse(
      await f.ctx.fs.readFile(join(f.task.runtimeDir, "verification.json")),
    )
    expect(receipt.id).toBe(third.data.assignment)
    const passed = await f.judge(true)
    expect(passed.ok && passed.data.phase).toBe("final")
  })

  // The gate run of 11 November 2026: the judge failed five points as "environment: … an unrelated
  // untracked test". A check that was recorded on the clean copy is said so to the session and to
  // the judge, with the files that were left out, so the recorded run is read as the result.
  test("the Verify reply and the judge's brief carry a clean-copy check and the files it left out", async () => {
    const f = await fixture()
    const path = join(f.task.runtimeDir, "checks.json")
    const records = JSON.parse(await f.ctx.fs.readFile(path)) as Record<string, unknown>[]
    const leftOut = ["tests/zz-other-broken.test.ts", "tests/zz-other-scratch-1.test.ts"]
    records[records.length - 1] = { ...records.at(-1), leftOut, strays: leftOut }
    await f.ctx.fs.writeFile(path, `${JSON.stringify(records, null, 2)}\n`)
    const said = (text: string) => ({
      heading: text.includes("## Checks that passed on a clean copy"),
      files: leftOut.every((file) => text.includes(file)),
      noEnvironment: text.includes("no `environment:` failure"),
    })
    const all = { heading: true, files: true, noEnvironment: true }
    const plain = await verifyNow(f.ctx)
    if (!plain.ok) throw Error(plain.error.message)
    expect(said(await replyInstructions(plain.data, f.ctx))).toEqual(all)
    const judged = await verifyVerbCmd(f.ctx, "judge")
    if (!judged.ok) throw Error(judged.error.message)
    expect(said(await helperBrief(judged.data.helper, f.ctx))).toEqual(all)
    // A check that ran in the checkout says nothing of the kind.
    const clean = await fixture()
    const usual = await verifyVerbCmd(clean.ctx, "judge")
    if (!usual.ok) throw Error(usual.error.message)
    expect(said(await helperBrief(usual.data.helper, clean.ctx)).heading).toBe(false)
  })

  // Plan §3.7 (every verb is idempotent, no second judge): a judge handed out and not reporting yet
  // counts as at work, so asking again keeps it; only code that moved under it replaces it.
  test("verify judge again keeps a judge that has not reported yet, and replaces one whose code changed under it", async () => {
    const f = await fixture()
    const first = await verifyVerbCmd(f.ctx, "judge")
    if (!first.ok) throw Error(first.error.message)
    // No word from the helper yet: it is at work.
    const second = await verifyVerbCmd(f.ctx, "judge")
    if (!second.ok) throw Error(second.error.message)
    expect(second.data.assignment).toBe(first.data.assignment)
    await reportProgress(f.ctx, (first.data.helper as Helper).id as string, "running the steps")
    // The code moved: the judge at work reads something else than what is there now.
    f.commitCode()
    const third = await verifyVerbCmd(f.ctx, "judge")
    if (!third.ok) throw Error(third.error.message)
    expect(third.data.assignment).not.toBe(second.data.assignment)
  })
})

describe("plan amend", () => {
  async function edit(
    f: Awaited<ReturnType<typeof fixture>>,
    name: string,
    from: string,
    to: string,
  ) {
    const path = join(f.task.dir, name)
    const before = await f.ctx.fs.readFile(path)
    expect(before).toContain(from)
    await f.ctx.fs.writeFile(path, before.replace(from, to))
  }

  test("the agent's Done-means change is refused until the person's decision is recorded", async () => {
    const f = await fixture()
    await edit(
      f,
      "01-plan.md",
      "prints the semantic version from package.json and exits 0.",
      "prints the semantic version and the commit, and exits 0.",
    )
    const refused = await amendPlan(f.ctx, await f.reload(), {
      by: "agent",
      note: "the commit helps support",
    })
    expect(!refused.ok && refused.error.message).toContain("changes what the person approved")
    expect(!refused.ok && refused.error.message).toContain("Put those passages back as approved")
    expect(!refused.ok && refused.error.message).toContain("ask them through the question flow")
    expect(!refused.ok && refused.error.message).toContain("record their answer before amending")
  })

  test("the user's own words on a Done-means change are agreed and become the new baseline", async () => {
    const f = await fixture()
    await edit(
      f,
      "01-plan.md",
      "prints the semantic version from package.json and exits 0.",
      "prints the semantic version and the commit, and exits 0.",
    )
    const agreed = await amendPlan(f.ctx, await f.reload(), {
      by: "user",
      note: 'user: "print the commit too, support needs it"',
    })
    if (!agreed.ok) throw new Error(agreed.error.message)
    expect(agreed.ok && "changed" in agreed.data && agreed.data.changed[0]).toBe("01-plan.md")
    expect(await f.ctx.fs.readFile(join(f.task.dir, BUILD))).toContain(
      '- Plan (agreed): user: "print the commit too, support needs it"',
    )
    // The user's answer is the new baseline: a later amendment of the agent's own stays the agent's.
    await edit(
      f,
      "agents/02-implement.md",
      "Add one usage line.",
      "Add one usage line for the flag.",
    )
    expect(
      (await amendPlan(f.ctx, await f.reload(), { by: "agent", note: "usage wording" })).ok,
    ).toBe(true)
  })

  test("an amend that changes nothing is a quiet success that says where the note belongs", async () => {
    const f = await fixture()
    const amended = await amendPlan(f.ctx, await f.reload(), { by: "agent", note: "none" })
    expect(amended.ok && "changed" in amended.data && amended.data.changed).toEqual([])
    expect(amended.ok && String(amended.data.message)).toContain(
      "Nothing in the approved Plan changed",
    )
    expect(amended.ok && String(amended.data.message)).toContain("Notes")
  })
})

describe("a large build is judged by several judges side by side", () => {
  // Cards with no proof order: the judges share the tasks (a Plan proved by steps shares its steps).
  const big = bigOutline(8, 5)

  type Payload = Record<string, unknown>
  const sharesOf = (payload: Payload) =>
    (payload.helpers as Helper[]).map((h) => h.share as JudgeShare)

  /** What one judge records for its share: every verdict of the share, with the evidence it needs. */
  async function recordPart(
    f: Awaited<ReturnType<typeof fixture>>,
    payload: Payload,
    share: JudgeShare,
    options: { fail?: boolean } = {},
  ) {
    const n = Number(payload.iteration)
    const evidence = String(payload.evidence)
    await f.ctx.fs.mkdir(evidence)
    const proof = async (name: string) => {
      await f.ctx.fs.writeFile(join(evidence, name), "Command: app\nOutput: ok\nExit: 0\n")
      return `\`evidence/${name}\``
    }
    const lines =
      share.kind === "diff"
        ? [
            "- [PASS] check: `bun test` — recorded",
            `- [PASS] acceptance A1: observed — ${await proof(`it${n}-s${share.n}-a1.txt`)}`,
            `- [PASS] acceptance A2: observed — ${await proof(`it${n}-s${share.n}-a2.txt`)}`,
            "- [PASS] review: nothing found; docs: no doc impact",
          ]
        : [
            ...share.tasks.map(
              (id, i) =>
                `- [${options.fail && i === 0 ? "MISSING" : "PASS"}] dod ${id}: ${options.fail && i === 0 ? "not met" : "observed"}`,
            ),
            ...(await Promise.all(
              share.scenarios.map(
                async (k) =>
                  `- [PASS] scenario ${k}: ok — ${await proof(`it${n}-s${share.n}-sc${k}.txt`)}`,
              ),
            )),
          ]
    const block = partBlock(n, share.n, lines, {
      assignment: String(payload.assignment),
      revision: String(payload.revision),
      result: options.fail && share.kind !== "diff" ? "fail" : "pass",
      extra:
        share.kind === "diff"
          ? ["", "**Try it:**", "", "1. Run it: `app --version`", "2. Look for the version"]
          : [],
    })
    const path = String(payload.record_in)
    await f.ctx.fs.writeFile(
      path,
      appendToSection(await f.ctx.fs.readFile(path), "Verification", block),
    )
  }

  test("a build too large for one judge hands out one helper per share in one assignment", async () => {
    const f = await fixture(big)
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)
    const payload = reply.data
    expect(payload.helper).toBeUndefined()
    const helpers = payload.helpers as Helper[]
    const shares = sharesOf(payload)
    expect(shares.length).toBeGreaterThan(2)
    expect(helpers.every((h) => h.role === "judge" && h.when === "start")).toBe(true)
    expect(shares.flatMap((s) => s.tasks)).toHaveLength(40)
    expect(shares.flatMap((s) => s.scenarios)).toEqual([])
    expect(new Set(helpers.map((h) => h.id)).size).toBe(helpers.length)
    expect(payload.then_do).toBe("qualitylayer verify judge")
  })

  test("a small build keeps its one judge", async () => {
    const f = await fixture()
    const reply = await verifyVerbCmd(f.ctx, "judge")
    expect(reply.ok && reply.data.helpers).toBeUndefined()
    expect(reply.ok && (reply.data.helper as Helper).share).toBeUndefined()
  })

  test("the parts together pass the round, which counts once", async () => {
    const f = await fixture(big)
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)
    for (const share of sharesOf(reply.data)) await recordPart(f, reply.data, share)
    const passed = await verifyNow(f.ctx)
    expect(passed.ok && passed.data.phase).toBe("final")
    const task = await f.reload()
    expect(task.iterations).toBe(1)
  })

  test("three parallel parts without Revision lines are stamped before the round is counted", async () => {
    const f = await fixture(big)
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)
    expect(sharesOf(reply.data)).toHaveLength(3)
    for (const share of sharesOf(reply.data)) await recordPart(f, reply.data, share)
    const path = String(reply.data.record_in)
    await f.ctx.fs.writeFile(
      path,
      (await f.ctx.fs.readFile(path)).replace(/^\*\*Revision:\*\*.*\n/gm, ""),
    )
    const passed = await verifyNow(f.ctx)
    expect(passed.ok && passed.data.phase).toBe("final")
    const iteration = (await readBuildRecord(f.ctx, f.task)).verification[0]
    expect(iteration?.parts?.map((part) => part.revision)).toEqual([
      String(reply.data.revision),
      String(reply.data.revision),
      String(reply.data.revision),
    ])
    expect((await f.reload()).iterations).toBe(1)
  })

  test("a partially stamped current assignment is normalized before strict validation", async () => {
    const f = await fixture(big)
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)
    for (const share of sharesOf(reply.data)) await recordPart(f, reply.data, share)
    const path = String(reply.data.record_in)
    const record = await f.ctx.fs.readFile(path)
    const stamp = `**Revision:** ${String(reply.data.revision)}\n`
    const lastStamp = record.lastIndexOf(stamp)
    expect(lastStamp).toBeGreaterThan(0)
    await f.ctx.fs.writeFile(
      path,
      record.slice(0, lastStamp) + record.slice(lastStamp + stamp.length),
    )
    const recovered = await verifyNow(f.ctx)
    expect(recovered.ok && recovered.data.phase).toBe("final")
    expect(
      (await readBuildRecord(f.ctx, f.task)).verification[0]?.parts?.map((part) => part.revision),
    ).toEqual(sharesOf(reply.data).map(() => String(reply.data.revision)))
  })

  test("stamp normalization leaves foreign assignments and conflicting revisions refused", async () => {
    for (const foreign of ["assignment", "revision"] as const) {
      const f = await fixture(big)
      const reply = await verifyVerbCmd(f.ctx, "judge")
      if (!reply.ok) throw new Error(reply.error.message)
      for (const share of sharesOf(reply.data)) await recordPart(f, reply.data, share)
      const path = String(reply.data.record_in)
      const record = await f.ctx.fs.readFile(path)
      const split = record.lastIndexOf("### Iteration 1 · share 3")
      expect(split).toBeGreaterThan(0)
      const stamp = `**Revision:** ${String(reply.data.revision)}\n`
      const last = record.slice(split).replace(stamp, "")
      const changed =
        foreign === "assignment"
          ? last.replace(
              `**Assignment:** ${String(reply.data.assignment)}`,
              "**Assignment:** foreign",
            )
          : last.replace("**Judge:**", "**Revision:** conflicting-source\n**Judge:**")
      await f.ctx.fs.writeFile(path, record.slice(0, split).replaceAll(stamp, "") + changed)
      const refused = await verifyNow(f.ctx)
      expect(refused.ok && refused.data.phase).toBe("verify")
      expect((await f.reload()).iterations).toBe(0)
      const parts = (await readBuildRecord(f.ctx, f.task)).verification[0]?.parts
      const foreignPart = parts?.find((part) => part.share === 3)
      if (foreign === "assignment") {
        expect(foreignPart?.assignment).toBe("foreign")
        expect(foreignPart?.revision).toBeUndefined()
      } else expect(foreignPart?.revision).toBe("conflicting-source")
    }
  })

  test("a failing share fails the round once", async () => {
    const f = await fixture(big)
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)
    const [first, ...others] = sharesOf(reply.data)
    await recordPart(f, reply.data, first as JudgeShare, { fail: true })
    for (const share of others) await recordPart(f, reply.data, share)
    const failed = await verifyNow(f.ctx)
    expect(failed.ok && failed.data.mode).toBe("fixing")
    const task = await f.reload()
    expect(task.iterations).toBe(1)
    expect((await f.rounds()).judgeRuns).toBe(1)
  })

  test("errors in a recorded share name that share's judge, in either recording order", async () => {
    for (const reverse of [false, true]) {
      const f = await fixture(big)
      const reply = await verifyVerbCmd(f.ctx, "judge")
      if (!reply.ok) throw new Error(reply.error.message)
      const shares = sharesOf(reply.data)
      for (const share of reverse ? shares.toReversed() : shares)
        await recordPart(f, reply.data, share)
      const path = String(reply.data.record_in)
      const valid = await f.ctx.fs.readFile(path)
      await f.ctx.fs.writeFile(
        path,
        valid
          .replace("- [PASS] dod T22: observed", "- [USER] dod T22: observed")
          .replace("- [PASS] dod T21: observed", "- [PASS] dod T21:")
          .replace("it1-s3-a1.txt`", "missing.txt:11`"),
      )
      const refused = await verifyVerbCmd(f.ctx, "judge")
      if (!refused.ok) throw new Error(refused.error.message)
      expect((refused.data.errors as { rule: string }[]).map((e) => e.rule).sort()).toEqual([
        "evidence-required",
        "evidence-resolves",
        "verdicts-complete",
      ])
      expect((await f.reload()).iterations).toBe(0)
      expect((await f.rounds()).judgeRuns).toBe(0)
      await f.ctx.fs.writeFile(path, valid)
      expect((await verifyNow(f.ctx)).ok).toBe(true)
      expect(await modeOf(f)).toBe("yours")
    }
  })

  // H46e: the judges run `validate` on their record before they report. It applies what `next`
  // applies, so a judge cannot pass `validate` and then be refused by `next`.
  test("validate on the judges' record names every error Verify then refuses it for", async () => {
    const f = await fixture(big)
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)
    for (const share of sharesOf(reply.data)) await recordPart(f, reply.data, share)
    const path = String(reply.data.record_in)
    const valid = await f.ctx.fs.readFile(path)
    expect((await validateCmd(f.ctx, [VERIFY])).ok).toBe(true)
    await f.ctx.fs.writeFile(
      path,
      valid
        .replace("[PASS] scenario 2:", "[USER] scenario 2:")
        .replace("- [PASS] dod T21: observed", "- [PASS] dod T21:")
        .replace("it1-s2-sc2.txt`", "missing.txt:11`"),
    )
    const validated = await validateCmd(f.ctx, [VERIFY])
    const refused = await verifyNow(f.ctx)
    if (!refused.ok) throw new Error(refused.error.message)
    const named = (errors: unknown) =>
      (errors as { line: number; rule: string; severity?: string }[])
        .filter((e) => e.severity !== "warning")
        .map((e) => `${e.line} ${e.rule}`)
        .sort()
    expect(named(refused.data.errors).length).toBeGreaterThan(0)
    expect(validated.ok).toBe(false)
    const reported = validated.ok ? [] : (validated.error as { errors?: unknown }).errors
    expect(named(reported)).toEqual(named(refused.data.errors))
  })

  // H46d: shares are read as they arrive, not only when the last one is in.
  test("Verify names the errors of the shares already recorded while another share is still out", async () => {
    const f = await fixture(big)
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)
    const shares = sharesOf(reply.data)
    const left = shares.at(-1) as JudgeShare
    for (const share of shares) if (share !== left) await recordPart(f, reply.data, share)
    const path = String(reply.data.record_in)
    const recorded = await f.ctx.fs.readFile(path)
    const broken = recorded.replace(/^- \[PASS\] dod (T\d+): observed$/m, "- [PASS] dod $1:")
    expect(broken).not.toBe(recorded)
    await f.ctx.fs.writeFile(path, broken)
    const early = await verifyNow(f.ctx)
    if (!early.ok) throw new Error(early.error.message)
    const errors = early.data.errors as { line: number; rule: string; message: string }[]
    expect(
      errors.some(
        (e) => e.message.startsWith("no part from") && e.message.includes(`share ${left.n} of`),
      ),
    ).toBe(true)
    const bad = broken.split("\n").findIndex((line) => /^- \[PASS\] dod T\d+:$/.test(line)) + 1
    expect(errors.some((e) => e.line === bad)).toBe(true)
    expect(String(early.data.message)).toContain(`line ${bad} `)
    expect((await f.reload()).iterations).toBe(0)
  })

  test("a failed round goes back to the build with the record's failed lines named", async () => {
    const f = await fixture(big)
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)
    const [first, ...others] = sharesOf(reply.data)
    await recordPart(f, reply.data, first as JudgeShare, { fail: true })
    for (const share of others) await recordPart(f, reply.data, share)
    const record = (await f.ctx.fs.readFile(String(reply.data.record_in))).split("\n")
    const failed = await verifyNow(f.ctx)
    if (!failed.ok) throw new Error(failed.error.message)
    expect(failed.data.mode).toBe("fixing")
    const lines = failed.data.failed_lines as { line: number; verdict: string; subject: string }[]
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ file: VERIFY, verdict: "MISSING" })
    expect(record[(lines[0]?.line ?? 0) - 1]).toContain(
      `[MISSING] dod ${lines[0]?.subject.split(" ")[1]}`,
    )
  })

  test("a share without a part is named, and only its judge is handed out again", async () => {
    const f = await fixture(big)
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)
    const shares = sharesOf(reply.data)
    const left = shares[1] as JudgeShare
    for (const share of shares) if (share !== left) await recordPart(f, reply.data, share)
    const refused = await verifyNow(f.ctx)
    if (!refused.ok) throw new Error(refused.error.message)
    expect(refused.data.phase).toBe("verify")
    expect((refused.data.errors as { message: string }[]).map((e) => e.message)).toEqual([
      expect.stringContaining(`no part from share ${left.n} of ${left.of}`),
    ])
    expect(refused.data.assignment).toBe(reply.data.assignment)
    expect((refused.data.helper as Helper).share?.n).toBe(left.n)
    await recordPart(f, reply.data, left)
    const passed = await verifyNow(f.ctx)
    expect(passed.ok && passed.data.phase).toBe("final")
  })
})
