// Two ways a Verify round could not move on: a judge's unread record that fails validation after the
// code moved (no new assignment could be made), and a project check the Plan no longer lists that
// still counted as red.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import type { CheckRecord } from "../../src/core/checks.ts"
import { writeConfig } from "../../src/core/config.ts"
import { appendToSection, readBuildRecord } from "../../src/core/docs/build-log.ts"
import { buildRevision } from "../../src/core/gate/revision.ts"
import { helperLines, reportProgress } from "../../src/core/helpers.ts"
import { verifyBrief } from "../../src/core/next/verify.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { readEvents } from "../../src/core/task/store.ts"
import { readAssignment } from "../../src/core/verification.ts"
import { setAsideReplaced, setAsideStaleUnread } from "../../src/core/verification-superseded.ts"
import { iterationBlock } from "../helpers/fixtures.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

/** A judge's record that fails `verdicts-complete`: every verdict line is gone. */
async function breakRecord(f: Awaited<ReturnType<typeof verifyFixture>>, path: string) {
  const text = await f.ctx.fs.readFile(path)
  await f.ctx.fs.writeFile(
    path,
    text
      .split("\n")
      .filter((line) => !/^- \[(PASS|FAIL|MISSING)\] (dod|scenario|acceptance)/.test(line))
      .join("\n"),
  )
}

async function unmatchedRecord() {
  const f = await verifyFixture()
  const first = await f.judge(true, false)
  if (!first.ok) throw new Error(first.error.message)
  const path = String(first.data.record_in)
  const valid = await f.ctx.fs.readFile(path)
  const at = valid.lastIndexOf("### Iteration 1")
  if (at < 0) throw new Error("Missing assigned fixture record")
  const block = valid
    .slice(at)
    .replace(
      `**Assignment:** ${String(first.data.assignment)}`,
      "**Assignment:** unknown-assignment",
    )
  await f.ctx.fs.writeFile(path, valid.slice(0, at) + block)
  const completeReportedWork = async () => {
    const helpers = (first.data.helpers ?? (first.data.helper ? [first.data.helper] : [])) as {
      id?: string
      role?: string
    }[]
    for (const helper of helpers) {
      if (helper.role !== "judge" || typeof helper.id !== "string") continue
      const done = await reportProgress(f.ctx, helper.id, "done")
      if (done === false) throw new Error("Advertised fixture judge completion was refused")
    }
  }
  return { f, first: first.data, path, block, completeReportedWork }
}

describe("explicit replacement of a single unmatched assignment", () => {
  test("requests a guarded fresh judge without counting or archiving the bad block", async () => {
    const { f, first, path, block, completeReportedWork } = await unmatchedRecord()
    await completeReportedWork()
    const plain = await verifyBrief(f.ctx, await f.reload())
    if (!plain.ok) throw new Error(plain.error.message)
    expect(plain.data.errors).toContainEqual(
      expect.objectContaining({ rule: "verification-assignment" }),
    )
    expect(plain.data.assignment).toBeUndefined()
    const fresh = await verifyVerbCmd(f.ctx, "judge")
    if (!fresh.ok) throw new Error(fresh.error.message)
    expect(fresh.data.assignment).toBeString()
    expect(fresh.data.assignment).not.toBe(first.assignment)
    expect((await readAssignment(f.ctx, f.task))?.id).toBe(String(fresh.data.assignment))
    expect(await f.ctx.fs.readFile(path)).toContain(block.trim())
    expect((await f.reload()).iterations).toBe(0)
    expect(
      (await readEvents(f.ctx, f.task)).some((event) => event.event === "verification_superseded"),
    ).toBe(false)
    expect((await helperLines(f.ctx, f.task)).some((helper) => !helper.done)).toBe(true)
    const repeated = await verifyVerbCmd(f.ctx, "judge")
    expect(repeated.ok && repeated.data.assignment).toBeUndefined()
    expect((await readAssignment(f.ctx, f.task))?.id).toBe(String(fresh.data.assignment))
  })

  test("an actually handed active judge prevents explicit replacement", async () => {
    const { f, first, path, block } = await unmatchedRecord()
    expect((await helperLines(f.ctx, f.task)).some((helper) => !helper.done)).toBe(true)
    const refused = await verifyVerbCmd(f.ctx, "judge")
    if (!refused.ok) throw new Error(refused.error.message)
    expect(refused.data.errors).toContainEqual(
      expect.objectContaining({ rule: "verification-assignment" }),
    )
    expect(refused.data.assignment).toBeUndefined()
    expect((await readAssignment(f.ctx, f.task))?.id).toBe(String(first.assignment))
    expect(await f.ctx.fs.readFile(path)).toContain(block.trim())
  })

  test("fresh current checks remain required before the replacement", async () => {
    const { f, first, completeReportedWork } = await unmatchedRecord()
    await completeReportedWork()
    await f.ctx.fs.remove(join(f.task.runtimeDir, "checks.json"))
    const waiting = await verifyVerbCmd(f.ctx, "judge")
    if (!waiting.ok) throw new Error(waiting.error.message)
    expect(waiting.data.command).toBe("qualitylayer verify --json")
    expect(waiting.data.assignment).toBeUndefined()
    expect((await readAssignment(f.ctx, f.task))?.id).toBe(String(first.assignment))
    await f.recordChecks()
    const fresh = await verifyVerbCmd(f.ctx, "judge")
    expect(fresh.ok && fresh.data.assignment).toBeString()
  })

  test("disabled independent review cannot consume the unmatched result", async () => {
    const { f, first, completeReportedWork } = await unmatchedRecord()
    await completeReportedWork()
    await writeConfig(f.ctx, { independentReview: { enabled: false } })
    const refused = await verifyVerbCmd(f.ctx, "judge")
    if (!refused.ok) throw new Error(refused.error.message)
    expect(refused.data.errors).toContainEqual(
      expect.objectContaining({ rule: "verification-assignment" }),
    )
    expect(refused.data.assignment).toBeUndefined()
    expect((await readAssignment(f.ctx, f.task))?.id).toBe(String(first.assignment))
    expect((await f.reload()).stage).toBe("verify")
    expect((await f.reload()).iterations).toBe(0)
  })

  for (const invalid of [
    "user-card",
    "split",
    "duplicate",
    "wrong-iteration",
    "unsafe-id",
  ] as const)
    test(`${invalid} is not eligible for explicit unmatched replacement`, async () => {
      const { f, first, path, completeReportedWork } = await unmatchedRecord()
      await completeReportedWork()
      const original = await f.ctx.fs.readFile(path)
      const at = original.lastIndexOf("### Iteration 1")
      const block = original.slice(at)
      const prefix = original.slice(0, at)
      const changed =
        invalid === "user-card"
          ? prefix + block.replace("[PASS] dod T1:", "[USER] dod T1:")
          : invalid === "split"
            ? `${prefix}${block.replace("### Iteration 1", "### Iteration 1 · share 1")}\n\n${block.replace("### Iteration 1", "### Iteration 1 · share 2")}`
            : invalid === "duplicate"
              ? `${original}\n\n${block}`
              : invalid === "wrong-iteration"
                ? prefix + block.replace("### Iteration 1", "### Iteration 2")
                : prefix + block.replace("unknown-assignment", "unknown/assignment")
      await f.ctx.fs.writeFile(path, changed)
      const refused = await verifyVerbCmd(f.ctx, "judge")
      if (!refused.ok) throw new Error(refused.error.message)
      expect(refused.data.errors).toBeDefined()
      expect(refused.data.assignment).toBeUndefined()
      expect((await readAssignment(f.ctx, f.task))?.id).toBe(String(first.assignment))
      expect((await f.reload()).iterations).toBe(0)
      expect(
        (await readEvents(f.ctx, f.task)).some(
          (event) => event.event === "verification_superseded",
        ),
      ).toBe(false)
      if (invalid === "split")
        expect((await readBuildRecord(f.ctx, f.task)).verification[0]?.parts).toHaveLength(2)
      if (invalid === "duplicate")
        expect((await readBuildRecord(f.ctx, f.task)).verification).toHaveLength(2)
    })
})

describe("an unread judge record the code moved past", () => {
  test("an invalid USER card verdict keeps its assignment and can be corrected without another run", async () => {
    const f = await verifyFixture()
    const first = await f.judge(true, false)
    if (!first.ok) throw new Error(first.error.message)
    const path = String(first.data.record_in)
    const valid = await f.ctx.fs.readFile(path)
    await f.ctx.fs.writeFile(path, valid.replace("[PASS] dod T1:", "[USER] dod T1:"))
    const refused = await verifyVerbCmd(f.ctx, "judge")
    if (!refused.ok) throw new Error(refused.error.message)
    expect(refused.data.errors).toContainEqual(
      expect.objectContaining({
        rule: "verdicts-complete",
        message: expect.stringContaining("[USER] dod T1"),
      }),
    )
    expect(refused.data.assignment).toBeUndefined()
    expect((await readAssignment(f.ctx, f.task))?.id).toBe(String(first.data.assignment))
    expect((await f.reload()).iterations).toBe(0)
    await f.ctx.fs.writeFile(path, valid)
    const corrected = await verifyBrief(f.ctx, await f.reload())
    if (!corrected.ok) throw new Error(corrected.error.message)
    expect(corrected.data.phase).toBe("final")
    expect((await f.reload()).iterations).toBe(1)
  })

  for (const missing of ["revision", "context"] as const)
    test(`missing ${missing} cannot supersede a malformed legacy record`, async () => {
      const f = await verifyFixture()
      const first = await f.judge(true, false)
      if (!first.ok) throw new Error(first.error.message)
      const path = String(first.data.record_in)
      await breakRecord(f, path)
      const original = await f.ctx.fs.readFile(path)
      const receipt = await readAssignment(f.ctx, f.task)
      if (!receipt) throw new Error("Missing fixture assignment")
      await f.ctx.fs.writeFile(
        join(f.task.runtimeDir, "verification.json"),
        JSON.stringify({ ...receipt, [missing]: undefined }),
      )
      f.commitCode()
      expect(await setAsideStaleUnread(f.ctx, f.task)).toEqual([])
      expect(await f.ctx.fs.readFile(path)).toBe(original)
      expect((await f.reload()).iterations).toBe(0)
    })

  for (const mismatch of ["id", "iteration"] as const)
    test(`an archived assignment with another ${mismatch} cannot supersede a record`, async () => {
      const f = await verifyFixture()
      const first = await f.judge(true, false)
      if (!first.ok) throw new Error(first.error.message)
      const path = String(first.data.record_in)
      await breakRecord(f, path)
      const original = await f.ctx.fs.readFile(path)
      const receipt = await readAssignment(f.ctx, f.task)
      if (!receipt) throw new Error("Missing fixture assignment")
      await f.ctx.fs.writeFile(
        join(f.task.runtimeDir, "verification.json"),
        JSON.stringify({ ...receipt, id: "another-current" }),
      )
      await f.ctx.fs.writeFile(
        join(f.task.runtimeDir, "judgements", `${receipt.id}.json`),
        JSON.stringify({ ...receipt, [mismatch]: mismatch === "id" ? "wrong-archive" : 2 }),
      )
      f.commitCode()
      expect(await setAsideStaleUnread(f.ctx, f.task)).toEqual([])
      expect(await f.ctx.fs.readFile(path)).toBe(original)
    })

  for (const location of ["current", "archived"] as const)
    test(`incomplete ${location} owned metadata cannot count as an expired context`, async () => {
      const f = await verifyFixture()
      const first = await f.judge(true, false)
      if (!first.ok) throw new Error(first.error.message)
      const path = String(first.data.record_in)
      await breakRecord(f, path)
      const original = await f.ctx.fs.readFile(path)
      const receipt = await readAssignment(f.ctx, f.task)
      if (!receipt) throw new Error("Missing fixture assignment")
      const malformed = { ...receipt, execution: { mode: "owned-export" } }
      await f.ctx.fs.writeFile(
        join(f.task.runtimeDir, "verification.json"),
        JSON.stringify(location === "current" ? malformed : { ...receipt, id: "another-current" }),
      )
      if (location === "archived")
        await f.ctx.fs.writeFile(
          join(f.task.runtimeDir, "judgements", `${receipt.id}.json`),
          JSON.stringify(malformed),
        )
      expect(await buildRevision(f.ctx, f.task)).toBe(receipt.revision)
      expect(await setAsideStaleUnread(f.ctx, f.task)).toEqual([])
      expect(await f.ctx.fs.readFile(path)).toBe(original)
      expect((await f.reload()).iterations).toBe(0)
    })

  test("an unknown split-part assignment preserves the entire unread record", async () => {
    const f = await verifyFixture()
    const first = await f.judge(true, false)
    if (!first.ok) throw new Error(first.error.message)
    const path = String(first.data.record_in)
    const text = await f.ctx.fs.readFile(path)
    const block = text.slice(text.lastIndexOf("### Iteration 1"))
    const split =
      text.replace("### Iteration 1", "### Iteration 1 · share 1") +
      "\n\n" +
      block
        .replace("### Iteration 1", "### Iteration 1 · share 2")
        .replace(String(first.data.assignment), "unknown-part")
    await f.ctx.fs.writeFile(path, split)
    expect((await readBuildRecord(f.ctx, f.task)).verification[0]?.parts).toHaveLength(2)
    f.commitCode()
    expect(await setAsideStaleUnread(f.ctx, f.task)).toEqual([])
    expect(await f.ctx.fs.readFile(path)).toBe(split)
  })

  for (const mismatch of ["assignment", "revision"] as const)
    test(`mismatched split-part ${mismatch} cannot discard either judge's block`, async () => {
      const f = await verifyFixture()
      const first = await f.judge(true, false)
      if (!first.ok) throw new Error(first.error.message)
      const receipt = await readAssignment(f.ctx, f.task)
      if (!receipt) throw new Error("Missing fixture assignment")
      const path = String(first.data.record_in)
      const text = await f.ctx.fs.readFile(path)
      const block = text.slice(text.lastIndexOf("### Iteration 1"))
      let second = block.replace("### Iteration 1", "### Iteration 1 · share 2")
      if (mismatch === "assignment") {
        second = second.replace(receipt.id, "different-part")
        await f.ctx.fs.writeFile(
          join(f.task.runtimeDir, "judgements", "different-part.json"),
          JSON.stringify({ ...receipt, id: "different-part" }),
        )
      } else second = second.replace(receipt.revision, "0".repeat(64))
      const split = `${text.replace("### Iteration 1", "### Iteration 1 · share 1")}\n\n${second}`
      await f.ctx.fs.writeFile(path, split)
      expect((await readBuildRecord(f.ctx, f.task)).verification[0]?.parts).toHaveLength(2)
      f.commitCode()
      expect(await setAsideStaleUnread(f.ctx, f.task)).toEqual([])
      expect(await f.ctx.fs.readFile(path)).toBe(split)
    })

  test("next judge sets it aside, keeps its text, and assigns the new HEAD", async () => {
    const f = await verifyFixture()
    const first = await f.judge(true, false)
    if (!first.ok) throw new Error(first.error.message)
    const path = String(first.data.record_in)
    await breakRecord(f, path)
    const oldAssignment = String(first.data.assignment)
    f.commitCode()
    await f.recordChecks()

    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)

    // A new assignment for the new HEAD, for the same iteration number.
    expect(reply.data.assignment).toBeString()
    expect(reply.data.assignment).not.toBe(oldAssignment)
    expect(reply.data.iteration).toBe(1)
    expect((await readAssignment(f.ctx, f.task))?.head).toBe("head-1")
    expect(reply.data.errors).toBeUndefined()

    // The old block left the Verify document and is kept verbatim in a records file.
    expect((await readBuildRecord(f.ctx, f.task)).verification).toEqual([])
    const kept = join(f.task.dir, "records", "it1-superseded-head.md")
    expect(await f.ctx.fs.exists(kept)).toBe(true)
    const text = await f.ctx.fs.readFile(kept)
    expect(text).toContain("### Iteration 1")
    expect(text).toContain(`**Assignment:** ${oldAssignment}`)
    expect(text).toContain("ruled on commit `head`")
  })

  test("an unstamped obsolete record still uses its exact assigned receipt", async () => {
    const f = await verifyFixture()
    const first = await f.judge(true, false)
    if (!first.ok) throw new Error(first.error.message)
    const path = String(first.data.record_in)
    await breakRecord(f, path)
    const original = (await f.ctx.fs.readFile(path)).replace(/^\*\*Revision:\*\*.*\n?/gm, "")
    await f.ctx.fs.writeFile(path, original)
    f.commitCode()
    expect(await setAsideStaleUnread(f.ctx, f.task)).toEqual([1])
    const archive = await f.ctx.fs.readFile(join(f.task.dir, "records", "it1-superseded-head.md"))
    expect(archive).toContain(`**Assignment:** ${String(first.data.assignment)}`)
    expect(archive).not.toContain("**Revision:**")
    expect((await f.reload()).iterations).toBe(0)
  })

  test("the same record is still sent back to its judge while HEAD stands, and by plain next", async () => {
    const f = await verifyFixture()
    const first = await f.judge(true, false)
    if (!first.ok) throw new Error(first.error.message)
    await breakRecord(f, String(first.data.record_in))
    const same = await verifyVerbCmd(f.ctx, "judge")
    expect(same.ok && same.data.errors).toBeDefined()
    expect((await readBuildRecord(f.ctx, f.task)).verification).toHaveLength(1)

    f.commitCode()
    const plain = await verifyBrief(f.ctx, await f.reload())
    expect(plain.ok && plain.data.errors).toBeDefined()
    expect(plain.ok && plain.data.warnings).toEqual([expect.stringContaining("HEAD is head-1")])
    expect((await readBuildRecord(f.ctx, f.task)).verification).toHaveLength(1)
  })

  test("a record that validates is read and counted, not set aside", async () => {
    const f = await verifyFixture()
    const first = await f.judge(true, false)
    if (!first.ok) throw new Error(first.error.message)
    f.commitCode()
    const read = await verifyVerbCmd(f.ctx, "judge")
    if (!read.ok) throw new Error(read.error.message)
    expect((await f.reload()).iterations).toBe(1)
    expect(await f.ctx.fs.exists(join(f.task.dir, "records", "it1-superseded-head.md"))).toBe(false)
  })

  test("recheck explains that it recorded the earlier failure before a fresh assignment", async () => {
    const f = await verifyFixture()
    const first = await f.judge(false, false)
    if (!first.ok) throw new Error(first.error.message)
    f.commitCode()
    await f.recordChecks()

    const counted = await verifyVerbCmd(f.ctx, "recheck")
    if (!counted.ok) throw new Error(counted.error.message)
    expect(counted.data).toMatchObject({
      phase: "verify",
      mode: "fixing",
      message:
        "Recorded the earlier failed review after the worktree changed. If you’ve fixed what it found, run qualitylayer verify recheck again to request a fresh judge for the current code.",
      then_do: "qualitylayer verify recheck",
    })
    expect(counted.data.helper).toBeUndefined()
    expect(counted.data.failed_lines).toBeDefined()
    expect((await f.reload()).iterations).toBe(1)

    const fresh = await verifyVerbCmd(f.ctx, "recheck")
    if (!fresh.ok) throw new Error(fresh.error.message)
    expect(fresh.data.assignment).toBeString()
    expect(fresh.data.assignment).not.toBe(first.data.assignment)
    expect((await readAssignment(f.ctx, f.task))?.head).toBe("head-1")
  })

  test("a counted iteration is never set aside", async () => {
    const f = await verifyFixture()
    await f.judge(true)
    const counted = await f.reload()
    expect(counted.iterations).toBe(1)
    f.commitCode()
    expect(await setAsideStaleUnread(f.ctx, counted)).toEqual([])
    expect((await readBuildRecord(f.ctx, counted)).verification).toHaveLength(1)
  })
})

describe("the project checks list decides which red check counts", () => {
  const oldCheck = async (
    f: Awaited<ReturnType<typeof verifyFixture>>,
    revision: string,
  ): Promise<void> => {
    const path = join(f.task.runtimeDir, "checks.json")
    const before = (await f.ctx.fs.exists(path))
      ? (JSON.parse(await f.ctx.fs.readFile(path)) as CheckRecord[])
      : []
    const record: CheckRecord = {
      scope: "all",
      command: "cd qualitylayer && bun run test",
      exit: null,
      revision,
      at: f.clock.now(),
      ran: true,
    }
    await f.ctx.fs.writeFile(path, `${JSON.stringify([...before, record], null, 2)}\n`)
  }

  test("a command no longer in the list leaves no fix helper: with none run, checks come first", async () => {
    const f = await verifyFixture(undefined, { checks: false })
    // The old bare command timed out at this very revision; the Plan lists `bun test` now.
    await oldCheck(f, await buildRevision(f.ctx, f.task))
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)
    expect(reply.data.helper).toBeUndefined()
    expect(reply.data.assignment).toBeUndefined()
    expect(reply.data.command).toBe("qualitylayer verify --json")
    expect(reply.data.then_do).toBe("qualitylayer verify judge")
    expect(String(reply.data.instructions)).not.toContain("exited")
  })

  test("a removed command's old red result is ignored once the current commands are green", async () => {
    const f = await verifyFixture(undefined, { checks: false })
    await oldCheck(f, await buildRevision(f.ctx, f.task))
    await f.recordChecks(0)
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)
    expect(reply.data.assignment).toBeString()
    expect((reply.data.helper as { role: string }).role).toBe("judge")
  })

  test("a current command red at this revision reaches the judge as evidence, not a fix helper", async () => {
    const f = await verifyFixture(undefined, { checks: false })
    await oldCheck(f, await buildRevision(f.ctx, f.task))
    await f.recordChecks(1)
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)
    expect(reply.data.assignment).toBeString()
    expect((reply.data.helper as { role: string }).role).toBe("judge")
  })

  test("a current command red at an earlier revision: the checks run again first", async () => {
    const f = await verifyFixture(undefined, { checks: false })
    await f.recordChecks(1)
    f.changeCode()
    const reply = await verifyVerbCmd(f.ctx, "judge")
    if (!reply.ok) throw new Error(reply.error.message)
    expect(reply.data.helper).toBeUndefined()
    expect(reply.data.assignment).toBeUndefined()
    expect(reply.data.command).toBe("qualitylayer verify --json")
    expect(reply.data.then_do).toBe("qualitylayer verify judge")
  })
})

describe("blocks set aside from the Verify record", () => {
  /** An iteration block for `id`, tagged so each block can be told apart (all of equal length). */
  const blockFor = (id: string, tag: string, revision?: string) =>
    iterationBlock(1, true, false, "it1-runtime.txt")
      .replace(
        "### Iteration 1",
        `### Iteration 1\n\n**Assignment:** ${id}${revision ? `\n**Revision:** ${revision}` : ""}`,
      )
      .replace("fresh helper", `fresh helper ${tag}`)

  const recordsHolding = async (f: Awaited<ReturnType<typeof verifyFixture>>, match: string) => {
    const folder = join(f.task.dir, "records")
    const names = (await f.ctx.fs.readdir(folder).catch(() => [] as string[])).filter((n) =>
      n.includes(match),
    )
    const held: Record<string, string[]> = {}
    for (const name of names) {
      const body = await f.ctx.fs.readFile(join(folder, name))
      held[name] = ["J1", "J2", "J3"].filter((tag) => body.includes(`fresh helper ${tag}`))
    }
    return held
  }

  test("P4: two replaced blocks of equal length before the current one: the current block is not cut", async () => {
    const f = await verifyFixture()
    const assigned = await verifyVerbCmd(f.ctx, "judge")
    if (!assigned.ok) throw new Error(assigned.error.message)
    const path = String(assigned.data.record_in)
    const revision = String(assigned.data.revision)
    const task = await f.reload()
    const ids = ["aaaa1111-0000", "bbbb2222-0000", String(assigned.data.assignment)]
    await f.ctx.fs.mkdir(join(task.runtimeDir, "judgements"))
    // Two assignments the harness handed out and a later one replaced.
    for (const id of ids.slice(0, 2))
      await f.ctx.fs.writeFile(join(task.runtimeDir, "judgements", `${id}.json`), "{}\n")
    await f.ctx.fs.mkdir(join(task.dir, "evidence"))
    await f.ctx.fs.writeFile(join(task.dir, "evidence", "it1-runtime.txt"), "x\n")
    let text = await f.ctx.fs.readFile(path)
    for (const [index, id] of ids.entries())
      text = appendToSection(text, "Verification", blockFor(id, `J${index + 1}`, revision))
    await f.ctx.fs.writeFile(path, text)
    expect(await setAsideReplaced(f.ctx, task)).toEqual([1, 1])
    const after = await f.ctx.fs.readFile(path)
    // The current assignment's block stays where it was; each replaced block is in records/, whole.
    expect(["J1", "J2", "J3"].map((tag) => after.includes(`fresh helper ${tag}`))).toEqual([
      false,
      false,
      true,
    ])
    expect(Object.values(await recordsHolding(f, "replaced")).sort()).toEqual([["J1"], ["J2"]])
    // And Verify reads the current block: no complaint about its assignment.
    const read = await verifyBrief(f.ctx, await f.reload())
    const rules = read.ok ? ((read.data.errors as { rule: string }[] | undefined) ?? []) : []
    expect(rules.map((e) => e.rule)).not.toContain("verification-assignment")
  })

  test("two stale unread blocks before the current one are archived whole, the current one stays", async () => {
    const f = await verifyFixture()
    const assigned = await verifyVerbCmd(f.ctx, "judge")
    if (!assigned.ok) throw new Error(assigned.error.message)
    const path = String(assigned.data.record_in)
    const task = await f.reload()
    const current = await readAssignment(f.ctx, task)
    if (current === null) throw new Error("no current assignment")
    // Assignments handed out for a build that has changed since: their inputs are obsolete.
    const receipt = (id: string) => ({
      id,
      iteration: 1,
      head: "oldhead",
      revision: "0".repeat(64),
      context: `${"0".repeat(64)}:x`,
    })
    await f.ctx.fs.mkdir(join(task.runtimeDir, "judgements"))
    for (const id of ["aaaa1111-0000", "bbbb2222-0000"])
      await f.ctx.fs.writeFile(
        join(task.runtimeDir, "judgements", `${id}.json`),
        `${JSON.stringify(receipt(id))}\n`,
      )
    let text = await f.ctx.fs.readFile(path)
    for (const [index, id] of ["aaaa1111-0000", "bbbb2222-0000", current.id].entries())
      text = appendToSection(text, "Verification", blockFor(id, `J${index + 1}`))
    await f.ctx.fs.writeFile(path, text)
    expect(await setAsideStaleUnread(f.ctx, task)).toEqual([1, 1])
    const after = await f.ctx.fs.readFile(path)
    expect(after.includes("fresh helper J1") || after.includes("fresh helper J2")).toBe(false)
    expect(after).toContain("fresh helper J3")
    expect(Object.values(await recordsHolding(f, "superseded")).sort()).toEqual([["J1"], ["J2"]])
  })
})
