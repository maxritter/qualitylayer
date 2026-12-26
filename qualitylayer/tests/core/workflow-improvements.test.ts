// Tests for workflow instruction fixes, cross-verb step-text deduplication, direct build-done
// Verify handoff, recheck focus, Second Opinion overlap with project checks, and `verdict finish`.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { PHASES, phaseText } from "#workflow"
import { verdictCmd } from "../../src/cli/commands/verdict.ts"
import { writeConfig } from "../../src/core/config.ts"
import { fillNames } from "../../src/core/docs/names.ts"
import { VERIFY_LANES } from "../../src/core/flow.ts"
import { writeBaseline } from "../../src/core/gate/baseline.ts"
import { open, readGate, record, settle } from "../../src/core/gate/gate.ts"
import { approvalFields, documentRevision } from "../../src/core/gate/revision.ts"
import { runStep } from "../../src/core/next/steps.ts"
import {
  brief,
  buildDoneVerb,
  buildStartVerb,
  taskStart,
  verifyVerbCmd,
} from "../../src/core/next.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, loadTask, patchReadme } from "../../src/core/task/store.ts"
import { finishVerdicts, recordVerdict } from "../../src/core/verdicts.ts"
import { helperBrief } from "../helpers/brief.ts"
import { writeCardsIn } from "../helpers/cardFiles.ts"
import { memCtx } from "../helpers/memCtx.ts"
import {
  keepRequest,
  replaceBody,
  TASK_CARDS,
  TASK_PLAN,
  TASK_PLAN_AGENTS,
} from "../helpers/taskDocs.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

describe("workflow instruction hygiene", () => {
  test("security review and recheck target agents/03-verify.md, not the people's file", () => {
    for (const name of ["quality-security", "quality-security-recheck"]) {
      const text = fillNames(phaseText(name) ?? "")
      expect(text, name).toContain("agents/03-verify.md")
      expect(text, name).not.toMatch(/(?<!agents\/)03-verify\.md/)
    }
  })

  test("research helper matches its template and does not ask for nested helpers", () => {
    const text = phaseText("research-helper") ?? ""
    expect(text).not.toContain("*Open questions*")
    expect(text).not.toContain("Helpers of your own")
    expect(text).toContain("without spawning nested helpers")
  })

  test("bugfix plan matches plan-bugfix.json without a nonexistent Edges probed section", () => {
    const text = phaseText("plan-bugfix") ?? ""
    expect(text).not.toContain("**Edges probed**")
  })

  test("flow.ts Fix rounds description no longer claims a two-round cap", () => {
    const fixLane = VERIFY_LANES.find((l) => l.id === "fix")
    expect(fixLane?.description).not.toContain("Two fix rounds is the limit")
  })

  test("judge brief explains citing a user-approved Plan amendment that leaves a step open as NOTE while preserving PASS proof", () => {
    const judge = phaseText("judge") ?? ""
    expect(judge).toContain("user-approved Plan amendment explicitly leaves an")
    expect(judge).toContain("record `[NOTE] acceptance A<n>: ...` stating what")
    expect(judge).toContain("never mark an unproved step `[PASS]`")
  })

  test("dead product phase is removed and no text carries a partial that is not its own", () => {
    expect(phaseText("product")).toBeUndefined()
    expect(phaseText("final")).not.toContain("# Asking the person")
    for (const name of PHASES) expect(phaseText(name), name).not.toContain("# Pictures")
  })
})

describe("cross-verb step-text deduplication", () => {
  test("task start records the plan brief so a follow-up brief plan in the same session does not re-emit it", async () => {
    const mem = memCtx({
      env: { CLAUDE_CODE_SESSION_ID: "dedupe-plan", QUALITYLAYER_NO_COCKPIT: "1" },
    })
    const started = await taskStart(mem.ctx, "Add CSV export for usage reports")
    if (!started.ok) throw new Error(started.error.message)
    const briefed = await brief(mem.ctx, "plan")
    if (!briefed.ok) throw new Error(briefed.error.message)
    expect(briefed.data.already).toBe(true)
    expect(String(briefed.data.instructions)).toContain("unchanged since this session read it")
    expect(typeof briefed.data.instructions_ref).toBe("string")
  })

  test("build start records implement text so brief implement does not repeat it, and build done hands off directly to Verify", async () => {
    const mem = memCtx({
      env: { CLAUDE_CODE_SESSION_ID: "dedupe-build", QUALITYLAYER_NO_COCKPIT: "1" },
    })
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    let task = await createTask(mem.ctx, repo.data, "Add version flag")
    await mem.ctx.fs.writeFile(
      join(task.dir, "01-plan.md"),
      replaceBody(await mem.ctx.fs.readFile(join(task.dir, "01-plan.md")), TASK_PLAN),
    )
    await mem.ctx.fs.writeFile(
      join(task.dir, "agents/01-plan.md"),
      keepRequest(await mem.ctx.fs.readFile(join(task.dir, "agents/01-plan.md")), TASK_PLAN_AGENTS),
    )
    for (const file of ["src/main.ts", "scripts/build.ts"])
      await mem.ctx.fs.writeFile(join(mem.repoRoot, file), "// fixture\n")
    await writeConfig(mem.ctx, { secondOpinion: { enabled: false } })
    expect((await open(mem.ctx, task, "01-plan.md")).ok).toBe(true)
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
    const gate = await readGate(mem.ctx, task)
    if (!gate) throw new Error("missing gate")
    expect((await settle(mem.ctx, task, gate)).ok).toBe(true)
    await writeCardsIn(mem.ctx.fs, task.dir, TASK_CARDS.replaceAll("- [ ]", "- [x]"))
    task = (await loadTask(mem.ctx, repo.data, task.slug)) ?? task

    const built = await buildStartVerb(mem.ctx)
    if (!built.ok) throw new Error(built.error.message)
    expect(built.data.phase).toBe("implement")
    expect(built.data.already).toBeUndefined()
    // Follow-up brief implement is deduplicated in the same session.
    const repeat = await brief(mem.ctx, "implement")
    if (!repeat.ok) throw new Error(repeat.error.message)
    expect(repeat.data.already).toBe(true)
    expect(String(repeat.data.instructions)).toContain("unchanged since this session read it")

    // Proving steps and running build done directly returns Verify's first move (checksFirst) without an extra brief verify hop.
    const green = async () => ({ exit: 0, ms: 5, output: "ok\n" })
    for (const [step, argv] of [
      ["A1", ["app", "--version"]],
      ["A2", ["app", "--unknown-flag"]],
    ] as const) {
      const proved = await runStep(
        mem.ctx,
        (await loadTask(mem.ctx, repo.data, task.slug)) ?? task,
        step,
        [...argv],
        green,
      )
      expect(proved.ok).toBe(true)
    }
    const done = await buildDoneVerb(mem.ctx, null)
    if (!done.ok) throw new Error(done.error.message)
    expect(done.data.phase).toBe("verify")
    expect(done.data.command).toBe("qualitylayer verify --json")
    expect(done.data.then_do).toBe("qualitylayer verify judge")
    expect(await mem.ctx.fs.readFile(String(done.data.instructions_ref))).toContain("Verify:")
  })
})

describe("verify recheck and bugfix improvements", () => {
  test("a bugfix task keeps verify-bugfix instructions during the security pass", async () => {
    const f = await verifyFixture(undefined, { quality: "none", trust: "files from users" })
    await patchReadme(f.ctx, f.task, { type: "bugfix" })
    const reloaded = await f.reload()
    await patchReadme(f.ctx, reloaded, {
      review_digest: await documentRevision(f.ctx, reloaded, "01-plan.md"),
      ...(await approvalFields(f.ctx, reloaded, "01-plan.md")),
    })
    await writeBaseline(f.ctx, await f.reload())
    const reply = await brief(f.ctx, "verify")
    if (!reply.ok) throw new Error(reply.error.message)
    expect(reply.data.quality_step).toEqual(["security"])
    const served =
      typeof reply.data.instructions_ref === "string"
        ? await f.ctx.fs.readFile(reply.data.instructions_ref)
        : String(reply.data.instructions)
    expect(served).toContain("## A bug's proof")
  })

  test("recheck judge omits whole-diff combined test-writing section", async () => {
    const f = await verifyFixture(undefined, {
      quality: "none",
      env: { CLAUDE_CODE_SESSION_ID: "recheck-focus" },
    })
    // First round gets combinedSection.
    const round1 = await verifyVerbCmd(f.ctx, "judge")
    if (!round1.ok) throw new Error(round1.error.message)
    const brief1 = await helperBrief(round1.data.helper, f.ctx)
    expect(brief1).toContain("## You also add the missing tests")

    // Fail round 1 via verdict finish, count it, and request recheck: round 2 skips whole-diff test authorship.
    const id1 = String(round1.data.assignment)
    const task1 = await f.reload()
    expect(
      (
        await recordVerdict(f.ctx, task1, {
          assignment: id1,
          item: "acceptance A1",
          verdict: "fail",
          text: "missing flag",
        })
      ).ok,
    ).toBe(true)
    expect(
      (
        await recordVerdict(f.ctx, task1, {
          assignment: id1,
          item: "acceptance A2",
          verdict: "fail",
          text: "wrong exit",
        })
      ).ok,
    ).toBe(true)
    expect(
      (
        await recordVerdict(f.ctx, task1, {
          assignment: id1,
          item: "review",
          verdict: "fail",
          text: "bug: flag missing",
        })
      ).ok,
    ).toBe(true)
    expect((await finishVerdicts(f.ctx, task1, { assignment: id1 })).ok).toBe(true)
    const read = await verifyVerbCmd(f.ctx, "judge")
    expect(read.ok && read.data.mode).toBe("fixing")
    const round2 = await verifyVerbCmd(f.ctx, "recheck")
    if (!round2.ok) throw new Error(round2.error.message)
    const brief2 = await helperBrief(round2.data.helper, f.ctx)
    expect(brief2).toContain("## This is a recheck")
    expect(brief2).not.toContain("## You also add the missing tests")
  })
})

describe("verdict finish renders and validates the iteration block from JSONL verdicts", () => {
  test("renders canonical Iteration block, auto-cites evidence in backticks, collapses singletons, and validates", async () => {
    const f = await verifyFixture(undefined, {
      quality: "none",
      env: { CLAUDE_CODE_SESSION_ID: "verdict-finish" },
    })
    const assigned = await verifyVerbCmd(f.ctx, "judge")
    if (!assigned.ok) throw new Error(assigned.error.message)
    const id = String(assigned.data.assignment)
    const task = await f.reload()
    await f.ctx.fs.mkdir(join(task.dir, "records"))
    await f.ctx.fs.writeFile(join(task.dir, "records", "a1.txt"), "1.0.0\n")
    await f.ctx.fs.writeFile(join(task.dir, "records", "a2.txt"), "unknown flag\n")

    // Record a superseded fail then pass for A1 (singleton latest wins), pass for A2, a note and pass for review.
    expect(
      (
        await recordVerdict(f.ctx, task, {
          assignment: id,
          item: "acceptance A1",
          verdict: "fail",
          text: "first try",
        })
      ).ok,
    ).toBe(true)
    expect(
      (
        await recordVerdict(f.ctx, task, {
          assignment: id,
          item: "acceptance A1",
          verdict: "pass",
          text: "printed 1.0.0",
          evidence: "records/a1.txt",
        })
      ).ok,
    ).toBe(true)
    expect(
      (
        await recordVerdict(f.ctx, task, {
          assignment: id,
          item: "acceptance A2",
          verdict: "pass",
          text: "exited 2 on unknown flag — `records/a2.txt`",
          evidence: "records/a2.txt",
        })
      ).ok,
    ).toBe(true)
    expect(
      (
        await recordVerdict(f.ctx, task, {
          assignment: id,
          item: "review",
          verdict: "note",
          text: "Minor naming nit in helper",
        })
      ).ok,
    ).toBe(true)
    expect(
      (
        await recordVerdict(f.ctx, task, {
          assignment: id,
          item: "review",
          verdict: "pass",
          text: "diff matches Plan; docs: no doc impact",
        })
      ).ok,
    ).toBe(true)

    const finished = await finishVerdicts(f.ctx, task, { assignment: id })
    expect(finished.ok).toBe(true)
    if (!finished.ok) return
    expect(finished.data.result).toBe("pass")
    expect(finished.data.verdicts).toBe(4)
    expect(finished.data.errors).toEqual([])

    const log = await f.ctx.fs.readFile(join(task.dir, "agents/03-verify.md"))
    expect(log).toContain("### Iteration 1")
    expect(log).toContain(`**Assignment:** ${id}`)
    expect(log).toContain("**Judge:** not confirmed (no helper reported)")
    // Evidence path auto-cited in backticks for A1, not duplicated for A2.
    expect(log).toContain("- [PASS] acceptance A1: printed 1.0.0 — `records/a1.txt`")
    expect(log).toContain("- [PASS] acceptance A2: exited 2 on unknown flag — `records/a2.txt`")
    expect(log).not.toContain("first try")
    expect(log).toContain("- [NOTE] review: Minor naming nit in helper")
    expect(log).toContain("- [PASS] review: diff matches Plan; docs: no doc impact")
    expect(log).toContain("**Result:** pass")

    // Re-running verdict finish via CLI replaces the existing block cleanly without duplicating it.
    const cli = await verdictCmd(f.ctx, ["finish", id, "--judge", "fresh reviewer"])
    expect(cli.ok).toBe(true)
    const updated = await f.ctx.fs.readFile(join(task.dir, "agents/03-verify.md"))
    expect(updated.match(/### Iteration 1/g)?.length).toBe(1)
    expect(updated).toContain("**Judge:** fresh reviewer")
  })

  test("parallel shares tagged with --share keep their verdicts isolated in verdict finish", async () => {
    const f = await verifyFixture(undefined, { quality: "none" })
    const judged = await verifyVerbCmd(f.ctx, "judge")
    if (!judged.ok) throw new Error(judged.error.message)
    const task = await f.reload()
    const id = String(judged.data.assignment)
    await f.ctx.fs.writeFile(join(task.dir, "records/a1.txt"), "1.0.0\n")

    expect(
      (
        await recordVerdict(f.ctx, task, {
          assignment: id,
          item: "acceptance A1",
          verdict: "pass",
          text: "printed 1.0.0",
          evidence: "records/a1.txt",
          share: 1,
        })
      ).ok,
    ).toBe(true)
    expect(
      (
        await recordVerdict(f.ctx, task, {
          assignment: id,
          item: "review",
          verdict: "fail",
          text: "Missing guard in parser; docs: no doc impact",
          share: 2,
        })
      ).ok,
    ).toBe(true)

    const s1 = await finishVerdicts(f.ctx, task, { assignment: id, share: 1, judge: "share 1" })
    const s2 = await finishVerdicts(f.ctx, task, { assignment: id, share: 2, judge: "share 2" })
    expect(s1.ok && s2.ok).toBe(true)
    if (!s1.ok || !s2.ok) return
    expect(s1.data.result).toBe("pass")
    expect(s1.data.verdicts).toBe(1)
    expect(s2.data.result).toBe("fail")
    expect(s2.data.verdicts).toBe(1)

    const log = await f.ctx.fs.readFile(join(task.dir, "agents/03-verify.md"))
    const [afterS1 = ""] = log.split("### Iteration 1 · share 2")
    expect(afterS1).toContain("### Iteration 1 · share 1")
    expect(afterS1).toContain("acceptance A1")
    expect(afterS1).not.toContain("Missing guard in parser")
    expect(log).toContain("### Iteration 1 · share 2")
    expect(log).toContain("Missing guard in parser")
  })
})

describe("working-tree instructions", () => {
  for (const phase of [
    "implement",
    "verify",
    "review",
    "review-triage",
    "verify-bugfix",
    "final",
    "ship",
  ]) {
    test(`${phase} leaves edits in the working tree`, () => {
      const text = (phaseText(phase) ?? "").replace(/\s+/g, " ")
      expect(text).toContain("working tree")
      expect(text).not.toMatch(
        /as commits on|and commit\b|commit the named|keep the fix commit|git commit -m/i,
      )
    })
  }
})
