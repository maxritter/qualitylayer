import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { recordAttestation } from "../../src/core/attestations.ts"
import type { Helper } from "../../src/core/briefs.ts"
import { type Checklist, readChecklist, userPoints } from "../../src/core/checklist.ts"
import { withoutAdded } from "../../src/core/docs/added.ts"
import { judgeShares } from "../../src/core/docs/rules/judge-shares.ts"
import { doneMeansOf, doneMeansPath } from "../../src/core/done-means.ts"
import { activity, reportProgress, startHelpers } from "../../src/core/helpers.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { recordVerdict } from "../../src/core/verdicts.ts"
import { readAssignment } from "../../src/core/verification.ts"
import { parseCards } from "../helpers/cardFiles.ts"
import { bigCards } from "../helpers/judgeShares.ts"
import { present } from "../helpers/present.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

type Fixture = Awaited<ReturnType<typeof verifyFixture>>

const rows = (list: Checklist) =>
  Object.fromEntries(list.groups.flatMap((g) => g.rows).map((r) => [r.id, r]))

const checklistOf = async (f: Fixture) => {
  const task = await f.reload()
  const list = await readChecklist(f.ctx, task, { helpers: await activity(f.ctx, task) })
  if (list === null) throw new Error("no checklist")
  return list
}

const judgeHelper = (id: string): Helper => ({
  role: "judge",
  id,
  when: "start",
  brief: "",
  fallback: "",
})

async function assigned(f: Fixture): Promise<string> {
  const reply = await verifyVerbCmd(f.ctx, "judge")
  if (!reply.ok) throw new Error(reply.error.message)
  return String(reply.data.assignment)
}

describe("the checklist before any judge", () => {
  test("a later revision of Done means replaces its original number in every checklist total", async () => {
    const f = await verifyFixture()
    const task = await f.reload()
    const path = doneMeansPath(task)
    const original = await f.ctx.fs.readFile(path)
    const before = await checklistOf(f)
    await f.ctx.fs.writeFile(
      path,
      original.replace(
        "\n## Scope",
        "\n> [!ADDED] build · clarified with you\n> ### 1. The version includes its beta suffix.\n>\n> Proved by a request.\n\n## Scope",
      ),
    )
    expect(await doneMeansOf(f.ctx, task)).toHaveLength(2)
    const list = await checklistOf(f)
    const points = present(
      list.groups.find((group) => group.id === "done"),
      'list.groups.find((group) => group.id === "done")',
    ).rows
    expect(points).toHaveLength(2)
    expect(points.find((p) => p.id === "done:1")?.label).toBe(
      "The version includes its beta suffix",
    )
    expect(list.total).toBe(before.total)
  })
  test("requirements added during the build appear in Verify, retaining their numbers", async () => {
    const f = await verifyFixture()
    const task = await f.reload()
    const path = doneMeansPath(task)
    const original = await f.ctx.fs.readFile(path)
    const changed = original.replace(
      "\n## Scope",
      "\n> [!ADDED] build · you asked for another check\n> ### 19. The new route refuses strangers.\n>\n> Proved by a request.\n\n> [!ADDED] build · you asked for a live restore\n> ### 20. The restore works live.\n>\n> Proved by a restore.\n\n## Scope",
    )
    expect(changed).not.toBe(original)
    await f.ctx.fs.writeFile(path, changed)
    const points = await doneMeansOf(f.ctx, task)
    expect(points.map((p) => p.n)).toEqual([1, 2, 19, 20])
    const list = await checklistOf(f)
    expect(rows(list)["done:19"]).toMatchObject({
      label: "The new route refuses strangers",
      state: "waiting",
    })
    expect(rows(list)["done:20"]).toMatchObject({
      label: "The restore works live",
      state: "waiting",
    })
    expect(list.total).toBe(6)
    // Earlier approvals still cover their original text: reading current scope never rewrites it.
    expect(withoutAdded(changed)).toBe(original)
  })

  test("lists every check from the start: the security review, project checks, Done means, the review", async () => {
    const f = await verifyFixture()
    const list = await checklistOf(f)
    expect(list.groups.map((g) => g.id)).toEqual(["before", "project", "done", "review"])
    const by = rows(list)
    expect(by["check:bun test"]).toMatchObject({ state: "passed", label: "bun test" })
    expect(by["done:1"]).toMatchObject({ state: "waiting", label: "The binary prints its version" })
    expect(by["done:2"]).toMatchObject({ state: "waiting", label: "An unknown flag still fails" })
    expect(by.review?.state).toBe("waiting")
    // Security does not run on this task: it is listed as off and counts for nothing.
    expect(by.security).toMatchObject({ off: true })
    expect(list.total).toBe(4)
    expect(list.passed).toBe(1)
    expect(list.failed).toBe(0)
  })

  test("a red project check is failed, and a missing record is waiting", async () => {
    const f = await verifyFixture(undefined, { checks: false })
    expect(rows(await checklistOf(f))["check:bun test"]?.state).toBe("waiting")
    await f.recordChecks(1)
    expect(rows(await checklistOf(f))["check:bun test"]?.state).toBe("failed")
  })

  test("on a trust-boundary task the security review is a check before checking", async () => {
    const f = await verifyFixture(undefined, { trust: "network input", quality: "none" })
    const by = rows(await checklistOf(f))
    expect(by.security).toMatchObject({ state: "waiting" })
    expect(by.security?.off).toBeUndefined()
  })
})

describe("verdict calls fill the list step by step", () => {
  test("each verdict turns its row, a fail names itself, and the header counts", async () => {
    const f = await verifyFixture()
    const id = await assigned(f)
    const task = await f.reload()
    await f.ctx.fs.mkdir(join(task.dir, "evidence"))
    await f.ctx.fs.writeFile(join(task.dir, "evidence", "it1-a1.txt"), "ok\n")
    const say = (item: string, verdict: string, text: string, evidence?: string) =>
      recordVerdict(f.ctx, task, {
        assignment: id,
        item,
        verdict,
        text,
        ...(evidence !== undefined ? { evidence } : {}),
      })
    expect((await checklistOf(f)).passed).toBe(1)
    await say("acceptance A1", "pass", "the version printed", "evidence/it1-a1.txt")
    let list = await checklistOf(f)
    // Point 1 rests on A1 alone: its step's pass proves it.
    expect(rows(list)["done:1"]).toMatchObject({ state: "passed" })
    expect(list.passed).toBe(2)
    await say("acceptance A2", "fail", "an unknown flag exits 0")
    list = await checklistOf(f)
    expect(rows(list)["done:2"]).toMatchObject({
      state: "failed",
      text: "Step A2 fails: an unknown flag exits 0",
    })
    // The failing step is listed beside its point, and the code review counts it as failed too.
    expect(rows(list)["acceptance:A2"]).toMatchObject({ state: "failed", extra: true })
    expect(rows(list).review?.state).toBe("failed")
    expect(list.failed).toBe(2)
    expect(list.passed).toBe(2)
    expect(list.total).toBe(4)
  })

  test("a failing definition of done or an acceptance step is listed as a failure, outside the count", async () => {
    const f = await verifyFixture()
    const id = await assigned(f)
    const task = await f.reload()
    await recordVerdict(f.ctx, task, {
      assignment: id,
      item: "dod T2",
      verdict: "missing",
      text: "the flag prints nothing",
    })
    const list = await checklistOf(f)
    const row = rows(list)["dod:T2"]
    expect(row).toMatchObject({ state: "failed", extra: true })
    expect(list.failed).toBe(1)
    expect(list.total).toBe(4)
    expect(rows(list).review?.state).toBe("failed")
  })

  test("what the judge wrote into agents/03-verify.md at the end shows the same way", async () => {
    const f = await verifyFixture()
    await f.judge(false)
    const list = await checklistOf(f)
    expect(rows(list)["dod:T2"]).toMatchObject({ state: "failed" })
    expect(rows(list)["done:2"]?.state).toBe("passed")
    expect(rows(list)["done:1"]?.state).toBe("passed")
    expect(list.rounds).toBe(1)
  })
})

describe("what is running and by whom", () => {
  test("the first check of a running judge is running, with its Now line", async () => {
    const f = await verifyFixture()
    await assigned(f)
    const task = await f.reload()
    await startHelpers(f.ctx, task, [judgeHelper("j1-ab")])
    await reportProgress(f.ctx, "j1-ab", "acceptance A1: runs the binary with --version")
    const list = await checklistOf(f)
    const running = list.groups.flatMap((g) => g.rows).filter((r) => r.state === "running")
    expect(running).toHaveLength(1)
    expect(running[0]).toMatchObject({ id: "done:1", who: "Checking" })
    expect(list.now).toEqual([
      { who: "Checking", line: "acceptance A1: runs the binary with --version" },
    ])
  })

  test("a build judged in parts names the part that runs each check", async () => {
    const cards = bigCards(3, 11)
    const shares = judgeShares(parseCards(cards))
    expect(shares).toHaveLength(3)
    const f = await verifyFixture(cards)
    await assigned(f)
    const task = await f.reload()
    await startHelpers(
      f.ctx,
      task,
      shares.map((s) => judgeHelper(`j1-s${s.n}-ab`)),
    )
    await reportProgress(f.ctx, "j1-s1-ab", "checking part 1 cards")
    await reportProgress(f.ctx, "j1-s2-ab", "dod T20")
    await reportProgress(f.ctx, "j1-s3-ab", "checking Done means and the diff")
    const list = await checklistOf(f)
    const by = rows(list)
    // The diff-wide part takes Done means and the review.
    expect(by["done:1"]).toMatchObject({ state: "running", who: "Checking · part 3 of 3" })
    expect(list.now).toEqual([
      { who: "Checking · part 1 of 3", line: "checking part 1 cards" },
      { who: "Checking · part 2 of 3", line: "dod T20" },
      { who: "Checking · part 3 of 3", line: "checking Done means and the diff" },
    ])
    // The count stays once the parts are done: "3 agents that did not write the code".
    expect(list.agents).toBe(3)
  })
  test("the checklist counts the agents that checked: none before a judge, the one judge, and still the one after it finished", async () => {
    const f = await verifyFixture()
    expect((await checklistOf(f)).agents).toBe(0)
    await assigned(f)
    const task = await f.reload()
    await startHelpers(f.ctx, task, [judgeHelper("j1-ab")])
    expect((await checklistOf(f)).agents).toBe(1)
    await reportProgress(f.ctx, "j1-ab", "done")
    expect((await checklistOf(f)).agents).toBe(1)
  })

  test("a finished judge leaves nothing running", async () => {
    const f = await verifyFixture()
    await assigned(f)
    const task = await f.reload()
    await startHelpers(f.ctx, task, [judgeHelper("j1-ab")])
    await reportProgress(f.ctx, "j1-ab", "done")
    const list = await checklistOf(f)
    expect(list.groups.flatMap((g) => g.rows).some((r) => r.state === "running")).toBe(false)
  })
})

describe("points only the person can confirm", () => {
  /** A fixture whose current round has the judge's `user` verdict on Done means 1. */
  const withUserPoint = async () => {
    const f = await verifyFixture()
    const id = await assigned(f)
    await recordVerdict(f.ctx, await f.reload(), {
      assignment: id,
      item: "acceptance A1",
      verdict: "user",
      text: "needs a live account; only you can sign in",
    })
    return f
  }

  test("a [USER] verdict from the judge adds a point of its own, with the judge's words", async () => {
    const f = await verifyFixture()
    const id = await assigned(f)
    await recordVerdict(f.ctx, await f.reload(), {
      assignment: id,
      item: "acceptance A1",
      verdict: "user",
      text: "needs a live account; only you can sign in",
    })
    const list = await checklistOf(f)
    expect(rows(list)["done:1"]).toMatchObject({
      state: "user",
      text: "needs a live account; only you can sign in",
    })
    expect(list.total).toBe(3)
    expect(list.failed).toBe(0)
  })

  test("an attestation settles the point, and userPoints says who attested", async () => {
    const f = await withUserPoint()
    const task = await f.reload()
    await recordAttestation(f.ctx, task, { item: "done 1", text: "Max made the call", by: "you" })
    const points = await userPoints(f.ctx, task)
    expect(points).toHaveLength(1)
    expect(points[0]).toMatchObject({
      id: "done:1",
      attested: { by: "you", text: "Max made the call" },
    })
    expect(rows(await checklistOf(f))["done:1"]).toMatchObject({ state: "passed" })
  })

  test("a confirmed point does not join the agents' count: 6 checks stay 6", async () => {
    const f = await withUserPoint()
    const task = await f.reload()
    const before = await checklistOf(f)
    await recordAttestation(f.ctx, task, { item: "done 1", text: "Max made the call", by: "you" })
    const after = await checklistOf(f)
    expect(after.total).toBe(before.total)
    expect(after.passed).toBe(before.passed)
  })

  test("an attestation on a check agents judge changes nothing: a failed point stays failed", async () => {
    const f = await verifyFixture()
    const id = await assigned(f)
    const task = await f.reload()
    await recordVerdict(f.ctx, task, {
      assignment: id,
      item: "acceptance A2",
      verdict: "fail",
      text: "an unknown flag exits 0",
    })
    // A file written by hand, as an agent that bypassed the command would leave it.
    await f.ctx.fs.mkdir(task.runtimeDir)
    await f.ctx.fs.writeFile(
      join(task.runtimeDir, "attestations.json"),
      JSON.stringify([{ item: "done:2", text: "fine", by: "agent", at: 1 }]),
    )
    expect(rows(await checklistOf(f))["done:2"]).toMatchObject({ state: "failed" })
  })
})

describe("the round the build log recorded stands", () => {
  test("a live verdict file written after the round cannot contradict it", async () => {
    const f = await verifyFixture()
    await f.judge(true)
    const task = await f.reload()
    const recorded = await readAssignment(f.ctx, task)
    const dir = join(task.runtimeDir, "verdicts")
    await f.ctx.fs.mkdir(dir)
    await f.ctx.fs.writeFile(
      join(dir, `${recorded?.id}.jsonl`),
      `${JSON.stringify({ at: 1, item: "acceptance:A1", verdict: "fail", text: "a stray late line" })}\n`,
    )
    expect(rows(await checklistOf(f))["done:1"]).toMatchObject({ state: "passed" })
  })
})

describe("row labels", () => {
  test("a failing acceptance step is named by the Plan's own words, not by its kind", async () => {
    const f = await verifyFixture()
    const id = await assigned(f)
    const task = await f.reload()
    await recordVerdict(f.ctx, task, {
      assignment: id,
      item: "acceptance A2",
      verdict: "fail",
      text: "an unknown flag exits 0",
    })
    const label = rows(await checklistOf(f))["acceptance:A2"]?.label ?? ""
    expect(label).toContain("unknown flag")
    expect(label).not.toMatch(/acceptance step|oracle/i)
  })
})

describe("the header's minutes", () => {
  test("project checks and checking, from the helpers' own times", async () => {
    const f = await verifyFixture(undefined, { quality: "none", checks: false })
    const task = await f.reload()
    await startHelpers(f.ctx, task, [judgeHelper("j1-ab")])
    await reportProgress(f.ctx, "j1-ab", "starting acceptance A1")
    f.clock.set(f.clock.now() + 4 * 60_000)
    await reportProgress(f.ctx, "j1-ab", "acceptance A1")
    const list = await checklistOf(f)
    expect(list.minutes.checking).toBe(4)
    expect(list.minutes.checks).toBe(0)
  })
})

describe("a re-check after a fix", () => {
  test("a recheck carries the points that passed while the new judge reports progress", async () => {
    const f = await verifyFixture()
    await f.judge(false)
    f.commitCode()
    f.touch("tests/version.test.ts")
    await f.finishFix()
    await verifyVerbCmd(f.ctx, "fix")
    await f.recordChecks()
    await assigned(f)
    const judge = (await activity(f.ctx, await f.reload())).find((row) => row.role === "judge")
    if (judge === undefined) throw new Error("no re-check judge was allocated")
    await reportProgress(f.ctx, judge.id, "re-checking acceptance A1")
    const by = rows(await checklistOf(f))
    // A recheck judges what failed and the lines the fix changed: the points that passed stand.
    expect(by["done:1"]).toMatchObject({ state: "passed", carried: true })
    expect(by["done:2"]).toMatchObject({ state: "passed", carried: true })
    // What failed (the card's definition of done, under the review) is judged again.
    expect(by["dod:T2"]).toBeUndefined()
    expect(by.review?.state).toBe("running")
  })
  test("before the fix is re-judged, the failure still shows", async () => {
    const f = await verifyFixture()
    await f.judge(false)
    const list = await checklistOf(f)
    expect(rows(list)["dod:T2"]).toMatchObject({ state: "failed", extra: true })
    expect(list.failed).toBe(1)
  })
})

describe("what the checks found", () => {
  test("a gap an earlier round found and a later round passes is listed as fixed, with its round", async () => {
    const f = await verifyFixture()
    await f.judge(false)
    expect((await checklistOf(f)).fixed ?? []).toEqual([])
    // The fix lands, and the next round passes everything.
    f.commitCode()
    f.touch("tests/version.test.ts")
    await f.finishFix()
    await verifyVerbCmd(f.ctx, "fix")
    await f.judge(true)
    const list = await checklistOf(f)
    expect(list.failed).toBe(0)
    expect(list.fixed).toEqual([
      expect.objectContaining({ id: "dod:T2", round: 1, text: "the flag prints nothing" }),
    ])
  })

  test("a gap still failing is open, not fixed", async () => {
    const f = await verifyFixture()
    await f.judge(false)
    const list = await checklistOf(f)
    expect(list.fixed ?? []).toEqual([])
    expect(list.failed).toBe(1)
  })
})

describe("project check times", () => {
  test("the minutes of the recorded suite runs", async () => {
    const f = await verifyFixture(undefined, { checks: false })
    const task = await f.reload()
    await f.ctx.fs.writeFile(
      join(task.runtimeDir, "checks.json"),
      JSON.stringify([
        {
          scope: "all",
          command: "bun test",
          exit: 0,
          revision: "r",
          at: 1,
          ran: true,
          ms: 172_000,
        },
        {
          scope: "all",
          command: "bun test",
          exit: 0,
          revision: "r",
          at: 2,
          ran: true,
          ms: 172_000,
        },
      ]),
    )
    expect((await checklistOf(f)).minutes.checks).toBe(6)
  })
})
