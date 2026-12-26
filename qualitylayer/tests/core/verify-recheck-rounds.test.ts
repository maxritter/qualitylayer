// A recheck follows the last counted round, whatever happens around it: a count that left the
// runtime folder behind, the code moving under a finished recheck, and a judge's record that no
// longer holds after the code moved. Also what `verdict finish` writes and says about the round.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { planCmd } from "../../src/cli/commands/plan.ts"
import { progressCmd } from "../../src/cli/commands/progress.ts"
import { validateCmd } from "../../src/cli/commands/validate.ts"
import { verdictCmd } from "../../src/cli/commands/verdict.ts"
import { lastIteration, parseIterations, readBuildRecord } from "../../src/core/docs/build-log.ts"
import { helperLines } from "../../src/core/helpers.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { readEvents } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { readAssignment } from "../../src/core/verification.ts"
import { helperBrief } from "../helpers/brief.ts"
import { atTerminal } from "../helpers/processesAbove.ts"
import { pointsBlock, verifyFixture } from "../helpers/verifyFixture.ts"

type Fixture = Awaited<ReturnType<typeof verifyFixture>>
type Reply = Awaited<ReturnType<typeof verifyVerbCmd>>

const data = (reply: Reply) => {
  if (!reply.ok) throw new Error(`${reply.error.code}: ${reply.error.message}`)
  return reply.data
}

/** A recheck's record: the failed step A2 and the diff, nothing carried is recorded again. */
const onlyA2 =
  (pass: boolean) =>
  (n: number): string =>
    pointsBlock(n, pass).replace(/- \[PASS\] acceptance A1: .*\n/, "")

/** Round 1 fails on A2; the build session fixes it and commits. */
async function failedAndFixed(f: Fixture): Promise<void> {
  data(await f.judge(false, true, { block: pointsBlock }))
  await verifyVerbCmd(f.ctx, "fix")
  f.commitCode()
}

describe("the round a recheck follows", () => {
  test("a counted round whose receipt and events lost its result is still the one a recheck follows", async () => {
    const f = await verifyFixture()
    await failedAndFixed(f)
    // Round 2, a recheck of round 1, fails again on A2 and is counted.
    data(await f.judge(false, true, { block: onlyA2(false) }))
    const task = await f.reload()
    expect(task.iterations).toBe(2)
    const second = await readAssignment(f.ctx, task)
    expect(second?.iteration).toBe(2)
    // The 21 December task: the Plan counts round 2, the runtime folder kept no result of it.
    const receipt = join(task.runtimeDir, "verification.json")
    const {
      result: _result,
      proof: _proof,
      counted: _counted,
      ...uncounted
    } = JSON.parse(await f.ctx.fs.readFile(receipt)) as Record<string, unknown>
    await f.ctx.fs.writeFile(receipt, `${JSON.stringify(uncounted)}\n`)
    const events = join(task.runtimeDir, "events.ndjson")
    const kept = (await f.ctx.fs.readFile(events))
      .split("\n")
      .filter((line) => !/"(verify_result|round_started)".*"(iteration|n)":2\b/.test(line))
    await f.ctx.fs.writeFile(events, kept.join("\n"))
    // The fix after round 2, then the recheck: it follows round 2 and carries round 1's A1.
    f.commitCode()
    const third = data(await verifyVerbCmd(f.ctx, "recheck"))
    expect(third.iteration).toBe(3)
    const assignment = await readAssignment(f.ctx, await f.reload())
    expect(assignment?.after).toEqual({ iteration: 2, head: String(second?.head) })
    const brief = await helperBrief(third.helper, f.ctx)
    expect(brief).toContain("## This is a recheck")
    expect(brief).toMatch(/Carried by QualityLayer[^\n]*A1 \(iteration 1\)/)
  })

  test("the code moving under a finished recheck keeps its verdicts: the round is read and counted, and rechecked", async () => {
    const f = await verifyFixture()
    await failedAndFixed(f)
    // The recheck is handed out and its judge writes a passing record of A2 and the diff…
    data(await f.judge(true, false, { block: onlyA2(true) }))
    const assigned = await readAssignment(f.ctx, await f.reload())
    expect(assigned?.after?.iteration).toBe(1)
    // …while another session's commit moves the checkout under it.
    f.commitCode()
    await f.recordChecks()
    const read = data(await verifyVerbCmd(f.ctx, "judge"))
    expect(read.assignment).toBeUndefined()
    const task = await f.reload()
    expect(task.iterations).toBe(2)
    // Its pass covers the code it was handed, so the person is not called for the code as it stands.
    expect(lastIteration(await readBuildRecord(f.ctx, task))?.result).toBe("pass")
    expect(read).toMatchObject({ phase: "verify", then_do: "qualitylayer verify recheck" })
    expect(await readVerifyMode(f.ctx, task)).not.toBe("yours")
    expect((await readEvents(f.ctx, task)).some((e) => e.event === "verification_superseded")).toBe(
      false,
    )
  })

  test("a recheck record that no longer holds after the code moved is set aside, and the next judge rechecks the same round", async () => {
    const f = await verifyFixture()
    await failedAndFixed(f)
    // The recheck's judge leaves A2 out, so its record does not hold…
    const bare = (n: number) => onlyA2(true)(n).replace(/- \[PASS\] acceptance A2: .*\n/, "")
    data(await f.judge(true, false, { block: bare }))
    const first = await readAssignment(f.ctx, await f.reload())
    // …and the code moves before it is read.
    f.commitCode()
    await f.recordChecks()
    const again = data(await verifyVerbCmd(f.ctx, "judge"))
    const task = await f.reload()
    expect((await readEvents(f.ctx, task)).map((e) => e.event)).toContain("verification_superseded")
    expect(again.assignment).toBeString()
    expect(again.assignment).not.toBe(first?.id)
    const next = await readAssignment(f.ctx, task)
    expect(next?.iteration).toBe(2)
    expect(next?.after).toEqual(first?.after)
    expect(await helperBrief(again.helper, f.ctx)).toContain("## This is a recheck")
  })
})

describe("verdict finish", () => {
  /** Round 1 fails, the fix is committed, and a recheck is handed out: its id and the task. */
  async function recheckAssigned() {
    const f = await verifyFixture()
    await failedAndFixed(f)
    const reply = data(await verifyVerbCmd(f.ctx, "recheck"))
    const task = await f.reload()
    await f.ctx.fs.mkdir(join(task.dir, "evidence"))
    await f.ctx.fs.writeFile(join(task.dir, "evidence", "it2-a2.txt"), "exit 1\n")
    return { f, task, id: String(reply.assignment) }
  }

  const verdict = async (f: Fixture, ...args: string[]) => {
    const said = await verdictCmd(f.ctx, args)
    if (!said.ok) throw new Error(said.error.message)
  }

  test("a review pass or a check recorded again replaces the earlier line; findings stay", async () => {
    const { f, task, id } = await recheckAssigned()
    await verdict(f, id, "acceptance A2", "pass", "exits 1", "--evidence", "evidence/it2-a2.txt")
    await verdict(f, id, "check", "pass", "`bun test` · exit 0 on the first run")
    await verdict(f, id, "check", "pass", "`bun test` · exit 0 on the current head")
    await verdict(f, id, "check", "pass", "`bun run lint` · exit 0")
    await verdict(f, id, "review", "pass", "The fix holds up; docs: no doc impact")
    await verdict(f, id, "review", "note", "A comment names the old flag")
    await verdict(f, id, "review", "pass", "The fix holds up, rechecked; docs: no doc impact")
    const finished = await verdictCmd(f.ctx, ["finish", id])
    expect(finished.ok && finished.data).toMatchObject({ result: "pass", errors: [] })
    const round = (await readBuildRecord(f.ctx, task)).verification.find((i) => i.n === 2)
    expect(round?.verdicts.map((v) => `${v.verdict} ${v.kind}: ${v.text}`)).toEqual([
      "PASS acceptance: exits 1 — `evidence/it2-a2.txt`",
      "PASS check: `bun test` · exit 0 on the current head",
      "PASS check: `bun run lint` · exit 0",
      "PASS review: The fix holds up, rechecked; docs: no doc impact",
      "NOTE review: A comment names the old flag",
    ])
  })

  test("the judge is called a fresh helper only once one reported", async () => {
    const { f, task, id } = await recheckAssigned()
    const judge = async () => {
      await verdict(f, id, "review", "pass", "The fix holds up; docs: no doc impact")
      const finished = await verdictCmd(f.ctx, ["finish", id])
      expect(finished.ok).toBe(true)
      return (await readBuildRecord(f.ctx, task)).verification.find((i) => i.n === 2)?.judge
    }
    expect(await judge()).toBe("not confirmed (no helper reported)")
    const helper = (await helperLines(f.ctx, task)).find((each) => each.id.startsWith("j2-"))
    const said = await progressCmd(f.ctx, ["Reading the fix", "--agent", String(helper?.id)])
    expect(said.ok, JSON.stringify(said)).toBe(true)
    expect(await judge()).toBe("fresh helper")
  })

  test("a recheck's record of the failed step validates, and finish says what validate says", async () => {
    const { f, id } = await recheckAssigned()
    await verdict(f, id, "acceptance A2", "pass", "exits 1", "--evidence", "evidence/it2-a2.txt")
    await verdict(f, id, "review", "pass", "The fix holds up; docs: no doc impact")
    const finished = await verdictCmd(f.ctx, ["finish", id])
    expect(finished.ok && finished.data).toMatchObject({ result: "pass", errors: [] })
    expect((await validateCmd(f.ctx, ["agents/03-verify.md"])).ok).toBe(true)
  })

  test("a full round that leaves a step out is refused by finish as validate refuses it", async () => {
    const f = await verifyFixture()
    const reply = data(await verifyVerbCmd(f.ctx, "judge"))
    const id = String(reply.assignment)
    const task = await f.reload()
    await f.ctx.fs.mkdir(join(task.dir, "evidence"))
    await f.ctx.fs.writeFile(join(task.dir, "evidence", "it1-a2.txt"), "exit 1\n")
    await verdict(f, id, "acceptance A2", "pass", "exits 1", "--evidence", "evidence/it1-a2.txt")
    await verdict(f, id, "review", "pass", "Fine; docs: no doc impact")
    const finished = await verdictCmd(f.ctx, ["finish", id])
    const errors = (finished.ok ? (finished.data as { errors: unknown }).errors : []) as {
      message: string
    }[]
    expect(errors.map((e) => e.message)).toContain("no verdict for acceptance step A1")
    const validated = await validateCmd(f.ctx, ["agents/03-verify.md"])
    expect(validated.ok).toBe(false)
    if (!validated.ok)
      expect(JSON.stringify(validated.error)).toContain("no verdict for acceptance step A1")
  })
})

describe("an amendment between two rounds", () => {
  /** The Plan is amended after round 1 failed on A2: `change` is what it reads then. */
  async function amended(by: "agent" | "user", change: (plan: string) => string) {
    const f = await verifyFixture()
    await failedAndFixed(f)
    const task = await f.reload()
    const file = join(task.dir, "01-plan.md")
    const before = await f.ctx.fs.readFile(file)
    const after = change(before)
    expect(after).not.toBe(before)
    await f.ctx.fs.writeFile(file, after)
    const amend = () => planCmd(f.ctx, ["amend", "--by", by, "--note", "Reads as built now"])
    const said = by === "user" ? await atTerminal(amend) : await amend()
    expect(said.ok, JSON.stringify(said)).toBe(true)
    await f.recordChecks()
    const reply = data(await verifyVerbCmd(f.ctx, "recheck"))
    const assignment = await readAssignment(f.ctx, await f.reload())
    return { assignment, brief: await helperBrief(reply.helper, f.ctx) }
  }

  test("outside Done means it stays a recheck: only what failed is proven again", async () => {
    const { assignment, brief } = await amended("agent", (plan) =>
      plan.replace("## Approach\n", "## Approach\n\nThe flag is read before any other argument.\n"),
    )
    expect(assignment?.after?.iteration).toBe(1)
    expect(brief).toContain("## This is a recheck")
    expect(brief).toMatch(/Carried by QualityLayer[^\n]*A1 \(iteration 1\)/)
  })

  test("in a Done means step it starts the review again, so the changed step is proven", async () => {
    const { assignment, brief } = await amended("user", (plan) =>
      plan.replace(/(\| A1 \|[^\n]*\|)([^|\n]+)\|\n/, "$1 prints the version and the commit |\n"),
    )
    expect(assignment?.after).toBeUndefined()
    expect(brief).not.toContain("## This is a recheck")
    expect(assignment?.stepTexts?.A1).toContain("prints the version and the commit")
  })
})

test("rounds are read by their number, wherever a block stands in the file", () => {
  const block = (n: number, result: string) =>
    `### Iteration ${n}\n\n**Judge:** fresh helper\n\n- [PASS] review: read\n\n**Result:** ${result}\n`
  const record = `## Verification\n\n${block(2, "pass")}\n${block(3, "pass")}\n${block(1, "fail")}`
  const rounds = parseIterations(record)
  expect(rounds.map((round) => round.n)).toEqual([1, 2, 3])
  expect(lastIteration({ verification: rounds })).toMatchObject({ n: 3, result: "pass" })
})
