// Verify's quality pass: the security review across a trust boundary; its severe findings go to
// one fix helper and are checked again; then the recorded checks and one judge.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { LOGS } from "../../src/core/docs/names.ts"
import { validateDoc } from "../../src/core/docs/validate.ts"
import { helperLines, reportProgress } from "../../src/core/helpers.ts"
import { buildDone } from "../../src/core/next/implement.ts"
import { brief as stepBrief, verifyVerbCmd } from "../../src/core/next.ts"
import { pageState } from "../../src/core/pages/state.ts"
import {
  ensureQualitySection,
  listedFindings,
  nextQualityOf,
  parseQualityPass,
  passRoles,
  qualityRecordSlot,
  qualityRows,
} from "../../src/core/polish.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { helperBrief } from "../helpers/brief.ts"
import { SECURITY_CLEAN, SECURITY_RECHECK, SECURITY_SEVERE } from "../helpers/scriptedAgent.ts"
import { taskBuild } from "../helpers/taskBuild.ts"
import { TASK_CARDS, TASK_PLAN } from "../helpers/taskDocs.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

const log = (...blocks: string[]) =>
  `# Build\n\n## Security\n\n${blocks.join("\n")}\n## Verification\n`

test("fresh review slots are distinct, idempotent and do not claim any result", async () => {
  const f = await verifyFixture(undefined, { quality: "none" })
  const path = join(f.task.dir, "agents/03-verify.md")
  await f.ctx.fs.writeFile(path, "# Verify\n\n## Security\n\n## Verification\n")
  await Promise.all([ensureQualitySection(f.ctx, f.task), ensureQualitySection(f.ctx, f.task)])
  const before = await f.ctx.fs.readFile(path)
  expect(qualityRecordSlot(before, false)).toBe("security")
  expect(qualityRecordSlot(before, true)).toBe("security-recheck")
  expect(before).not.toContain("quality-record:polish")
  expect(parseQualityPass(before).size).toBe(0)
  const security = "<!-- quality-record:security -->\n\n<!-- /quality-record:security -->"
  const afterSecurity = before.replace(
    security,
    "<!-- quality-record:security -->\n### Security\n\n**Result:** done · nothing severe\n<!-- /quality-record:security -->",
  )
  await f.ctx.fs.writeFile(path, afterSecurity)
  await ensureQualitySection(f.ctx, f.task)
  expect(await f.ctx.fs.readFile(path)).toBe(afterSecurity)
  expect(parseQualityPass(afterSecurity).get("security")?.result).toContain("done")
})
test("the page shows the re-check's result once there is one, not the first review's counts", async () => {
  const f = await verifyFixture(undefined, { quality: "none" })
  const path = join(f.task.dir, "agents/03-verify.md")
  const first =
    "### Security\n\n**Result:** fixes needed · 1 high\n- [ ] S1 high · src/x.ts:2 · a path from the flag · fix: refuse it\n"
  await f.ctx.fs.writeFile(path, log(first))
  expect((await pageState(f.ctx, f.task)).checks).toEqual([
    { label: "Security review", result: "fixes needed · 1 high" },
  ])
  await f.ctx.fs.writeFile(
    path,
    log(
      first,
      "### Security re-check\n\n**Result:** done · S1 is fixed\n- S1 fixed · refused now\n",
    ),
  )
  expect((await pageState(f.ctx, f.task)).checks).toEqual([
    { label: "Security review", result: "done · S1 is fixed" },
  ])
})

describe("the quality pass cursor", () => {
  test("the pass is the Security review across a trust boundary, and nothing without one", () => {
    expect(passRoles({ security: false })).toEqual([])
    expect(passRoles({ security: true })).toEqual(["security"])
    expect(nextQualityOf(["security"], log())).toEqual({ kind: "run", roles: ["security"] })
    expect(nextQualityOf([], log())).toEqual({ kind: "judge" })
  })

  test("a heading without its result line is a helper still at work", () => {
    expect(nextQualityOf(["security"], log("### Security\n"))).toEqual({
      kind: "run",
      roles: ["security"],
    })
  })

  test("a high finding goes to a fix helper; medium and low are listed", () => {
    const next = nextQualityOf(["security"], log(SECURITY_SEVERE))
    expect(next.kind).toBe("fix")
    if (next.kind !== "fix") return
    expect(next.items.map((i) => [i.id, i.severity])).toEqual([["S1", "high"]])
    expect(listedFindings(log(SECURITY_SEVERE)).map((i) => i.id)).toEqual(["S2"])
  })

  test("a fixed security finding is checked again", () => {
    const fixed = log(SECURITY_SEVERE.replace("- [ ] S1", "- [x] S1"))
    expect(nextQualityOf(["security"], fixed)).toEqual({
      kind: "run",
      roles: ["security"],
      recheck: ["S1"],
    })
    const rechecked = fixed.replace("## Verification", `${SECURITY_RECHECK}\n## Verification`)
    expect(nextQualityOf(["security"], rechecked)).toEqual({ kind: "judge" })
  })

  test("a clean review hands out nothing more; a re-check that named new findings is checked for them", () => {
    expect(nextQualityOf(["security"], log(SECURITY_CLEAN))).toEqual({ kind: "judge" })
    const found = log(
      SECURITY_CLEAN,
      "### Security re-check\n\n**Result:** fixes needed · 1 high\n- [x] S3 high · src/x.ts:2 · a path from the flag · fix: refuse it\n",
    )
    expect(nextQualityOf(["security"], found)).toEqual({
      kind: "run",
      roles: ["security"],
      recheck: ["S3"],
    })
  })

  test("the App's row says what the review is doing; security is off without a boundary", () => {
    expect(qualityRows([], log(), [])).toEqual([{ step: "security", state: "off" }])
    const waiting = qualityRows(["security"], log(), [])
    expect(waiting.map((r) => [r.step, r.state])).toEqual([["security", "waiting"]])
    const running = qualityRows(["security"], log(), ["q-security-ab1"])
    expect(running.map((r) => [r.step, r.state])).toEqual([["security", "running"]])
    const fixing = qualityRows(["security"], log(SECURITY_SEVERE), [])
    expect(fixing).toEqual([
      expect.objectContaining({ step: "security", state: "fixing", open: 1 }),
    ])
    const done = qualityRows(["security"], log(SECURITY_CLEAN), [])
    expect(done.map((r) => r.state)).toEqual(["done"])
  })
})

describe("Verify through its verbs", () => {
  test("missing dispatch cache and changed inputs recover the same pending brief without new owners", async () => {
    const f = await verifyFixture(undefined, { quality: "none", trust: "files from users" })
    const initial = await stepBrief(f.ctx, "verify")
    if (!initial.ok) throw new Error("initial quality dispatch failed")
    const helper = initial.data.helper as { id: string; brief_file: string }
    await f.ctx.fs.remove(join(f.task.runtimeDir, "quality-offers.json"))
    const interrupted = await stepBrief(f.ctx, "verify")
    expect(interrupted.ok && interrupted.data.helpers_pending).toEqual([helper])
    expect(interrupted.ok && interrupted.data.helper).toBeUndefined()
    for (const malformed of [null, [], "broken"]) {
      await f.ctx.fs.atomicWrite(
        join(f.task.runtimeDir, "quality-offers.json"),
        JSON.stringify(malformed),
      )
      const recovered = await stepBrief(f.ctx, "verify")
      expect(recovered.ok && recovered.data.helpers_pending).toEqual([helper])
    }
    f.commitCode()
    const moved = await stepBrief(f.ctx, "verify")
    expect(moved.ok && moved.data.helpers_pending).toEqual([helper])
    expect(await helperLines(f.ctx, f.task)).toHaveLength(1)
    await reportProgress(f.ctx, helper.id, "reading original brief")
    await reportProgress(f.ctx, helper.id, "done")
    const fresh = await stepBrief(f.ctx, "verify")
    expect(fresh.ok && (fresh.data.helper as { id: string }).id).not.toBe(helper.id)
  })

  for (const change of ["source", "stage"] as const)
    test(`a ${change} change during filing registers no stale helper or cross review`, async () => {
      const f = await verifyFixture(undefined, { quality: "none", trust: "files from users" })
      const write = f.ctx.fs.atomicWrite
      let changed = false
      f.ctx.fs.atomicWrite = async (path, text) => {
        await write(path, text)
        if (!changed && path.includes("/briefs/q-security-")) {
          changed = true
          if (change === "source") f.commitCode()
          // The task left Verify meanwhile: the person's approval shipped it.
          else await patchReadme(f.ctx, f.task, { stage: "shipped" })
        }
      }
      const reply = await stepBrief(f.ctx, "verify")
      expect(changed).toBe(true)
      expect(reply.ok && reply.data.quality_dispatch_wait).toBe(true)
      expect(reply.ok && reply.data.phase).toBe(change === "stage" ? "shipped" : "verify")
      expect(reply.ok && reply.data.helper).toBeUndefined()
      expect(reply.ok && reply.data.reviews).toBeUndefined()
      expect(await helperLines(f.ctx, f.task)).toEqual([])
    })

  test("repeated and concurrent next preserve an outstanding quality dispatch and its ownership", async () => {
    const f = await verifyFixture(undefined, { quality: "none", trust: "files from users" })
    const write = f.ctx.fs.atomicWrite
    let firstRegistration: { ids: string[]; offers?: Record<string, unknown> } | undefined
    f.ctx.fs.atomicWrite = async (path, body) => {
      if (path === join(f.task.runtimeDir, "helpers.json") && firstRegistration === undefined) {
        const registration = JSON.parse(body)
        if (registration.ids?.length) firstRegistration = registration
      }
      return write(path, body)
    }
    const replies = await Promise.all([stepBrief(f.ctx, "verify"), verifyVerbCmd(f.ctx, "judge")])
    const offers = replies.map((reply) =>
      reply.ok
        ? [
            reply.data.helper as {
              id: string
              brief_file: string
              model?: string
              effort?: string
            },
          ]
        : [],
    )
    expect(offers[0]).toHaveLength(1)
    expect(offers[1]).toEqual(offers[0])
    expect(
      firstRegistration?.ids.every((id) => firstRegistration?.offers?.[id] !== undefined),
    ).toBe(true)
    const initial = offers[0] ?? []
    const first = initial[0]
    if (!first) throw new Error("quality helper was not dispatched")
    const before = await f.ctx.fs.readFile(first.brief_file)
    await reportProgress(f.ctx, first.id, "reading the change")
    f.clock.set(f.clock.now() + 1000)
    const repeated = await stepBrief(f.ctx, "verify")
    expect(repeated.ok ? [repeated.data.helper] : []).toEqual(offers[0] ?? [])
    expect(repeated.ok && repeated.data.already_offered).toEqual(initial.map((helper) => helper.id))
    expect(await helperLines(f.ctx, f.task)).toHaveLength(1)
    expect((await helperLines(f.ctx, f.task)).find((row) => row.id === first.id)?.line).toBe(
      "reading the change",
    )
    expect(await f.ctx.fs.readFile(first.brief_file)).toBe(before)
    for (const helper of initial) await reportProgress(f.ctx, helper.id, "done")
    expect((await helperLines(f.ctx, f.task)).every((row) => row.done)).toBe(true)
  })

  test("the pass comes first: the security review, whatever the agent asks", async () => {
    const f = await verifyFixture(undefined, {
      quality: "none",
      trust: "network input from the local server",
    })
    for (const words of ["brief", "judge"] as const) {
      const reply =
        words === "brief" ? await stepBrief(f.ctx, "verify") : await verifyVerbCmd(f.ctx, words)
      expect(reply.ok).toBe(true)
      if (!reply.ok) return
      expect(reply.data.quality_step).toEqual(["security"])
      expect(reply.data.assignment).toBeUndefined()
      expect(reply.data.record_as).toBe("### Security")
      const helper = reply.data.helper as { role: string; brief_file: string }
      expect(helper.role).toBe("security")
      const brief = await helperBrief(helper, f.ctx)
      expect(brief).toContain("<!-- quality-record:security -->")
      expect(brief).toContain("network input from the local server")
      expect(String(reply.data.flow_line)).toContain("security review")
    }
  })

  test("the review reads the build's commits, never the working copy, and names each area they changed", async () => {
    const f = await verifyFixture(undefined, { quality: "none", trust: "files from users" })
    // Committed by the build: two areas. Another session's unsaved billing file is no commit.
    f.touch(
      "qualitylayer/src/ui/Setup.tsx",
      "qualitylayer/src/ui/Home.tsx",
      "docs/site/api/team/members.ts",
    )
    await f.addNewFile("docs/site/api/billing.ts", "export const unsaved = 1\n")
    const reply = await stepBrief(f.ctx, "verify")
    expect(reply.ok).toBe(true)
    if (!reply.ok) return
    const helper = reply.data.helper as { role: string }
    expect(helper.role).toBe("security")
    const brief = await helperBrief(helper, f.ctx)
    expect(brief).toContain("git diff 'base..HEAD' -- .")
    expect(brief).not.toContain("git diff 'base' --")
    expect(brief).toContain("`qualitylayer/src/ui` (2 files)")
    expect(brief).toContain("`docs/site/api` (1 file)")
    expect(brief).not.toContain("billing")
  })

  test("without a severe finding nothing is handed out beyond the pass", async () => {
    const f = await verifyFixture(undefined, { quality: "none", trust: "files from users" })
    const path = join(f.task.dir, "agents/03-verify.md")
    await stepBrief(f.ctx, "verify")
    await f.ctx.fs.writeFile(
      path,
      appendToSection(await f.ctx.fs.readFile(path), "Security", SECURITY_CLEAN),
    )
    const judge = await verifyVerbCmd(f.ctx, "judge")
    expect(judge.ok && typeof judge.data.assignment).toBe("string")
    // Commits after the pass closed (a fix round) are the judge's: the review does not read them.
    f.commitCode()
    const later = await stepBrief(f.ctx, "verify")
    expect(later.ok && later.data.quality_step).toBeUndefined()
  })

  test("Verify start writes agents/03-verify.md from its schema; the helpers record there, not in the build's record", async () => {
    const f = await verifyFixture(undefined, { quality: "none" })
    const verify = join(f.task.dir, "agents/03-verify.md")
    await f.ctx.fs.remove(verify)
    const reply = await stepBrief(f.ctx, "verify")
    expect(reply.ok && reply.data.record_in).toBe(verify)
    const written = await f.ctx.fs.readFile(verify)
    expect(written).toContain("## For the fix round")
    expect(written).toContain("## Security")
    expect(written).toContain("## Verification")
    const report = await validateDoc(f.ctx, f.task.dir, "agents/03-verify.md")
    // Valid as it stands: the helpers' blocks are still to come, and QualityLayer's own sections wait.
    expect(report.ok && report.data.errors).toEqual([])
    for (const path of [verify, `docs/plans/${f.task.slug}/agents/03-verify.md`]) {
      expect(await validateDoc(f.ctx, f.task.dir, path)).toEqual(report)
    }
    const foreign = await validateDoc(
      f.ctx,
      f.task.dir,
      "docs/plans/other-task/agents/03-verify.md",
    )
    expect(foreign.ok).toBe(false)

    expect(await f.ctx.fs.readFile(join(f.task.dir, LOGS.implement))).not.toContain("## Security")
  })

  test("build done writes agents/03-verify.md before the security review is handed out", async () => {
    const f = await taskBuild({
      cards: TASK_CARDS.replaceAll("- [ ]", "- [x]"),
      plan: TASK_PLAN.replace("**Trust boundary:** none", "**Trust boundary:** files from users"),
    })
    await patchReadme(f.ctx, f.task, { base: "base" })
    const verify = f.path("agents/03-verify.md")
    expect(await f.ctx.fs.exists(verify)).toBe(false)
    // The build's steps are proven in Verify here: the reason is recorded, the build goes on.
    const done = await buildDone(f.ctx, f.task, "the steps run in Verify")
    expect(done.ok).toBe(true)
    expect(await f.ctx.fs.exists(verify)).toBe(true)
    expect(await f.ctx.fs.readFile(verify)).toContain("## For the fix round")
    const reply = await stepBrief(f.ctx, "verify")
    expect(reply.ok).toBe(true)
    if (!reply.ok) return
    expect(reply.data.quality_step).toEqual(["security"])
    expect(reply.data.record_in).toBe(verify)
  })

  test("without a trust boundary no review runs; -security and +security override it", async () => {
    const plain = await verifyFixture(undefined, { quality: "none" })
    const reply = await stepBrief(plain.ctx, "verify")
    expect(reply.ok && reply.data.quality_step).toBeUndefined()
    const forced = await verifyFixture(undefined, { quality: "none", overrides: ["+security"] })
    const asked = await stepBrief(forced.ctx, "verify")
    expect(asked.ok && asked.data.quality_step).toEqual(["security"])
    const dropped = await verifyFixture(undefined, {
      quality: "none",
      trust: "files from users",
      overrides: ["-security"],
    })
    const without = await stepBrief(dropped.ctx, "verify")
    expect(without.ok && without.data.quality_step).toBeUndefined()
  })

  test("a severe finding is an open item to fix, then the security re-check, then the checks and the judge", async () => {
    const f = await verifyFixture(undefined, { quality: "none", trust: "files from users" })
    const path = join(f.task.dir, "agents/03-verify.md")
    const record = async (block: string) =>
      f.ctx.fs.writeFile(path, appendToSection(await f.ctx.fs.readFile(path), "Security", block))
    await record(SECURITY_SEVERE)
    const fix = await stepBrief(f.ctx, "verify")
    expect(fix.ok).toBe(true)
    if (!fix.ok) return
    expect(fix.data.quality_step).toBe("fix")
    expect((fix.data.open_items as { id: string }[]).map((i) => i.id)).toEqual(["S1"])

    await f.ctx.fs.writeFile(
      path,
      (await f.ctx.fs.readFile(path)).replace("- [ ] S1 ", "- [x] S1 "),
    )
    const recheck = await stepBrief(f.ctx, "verify")
    expect(recheck.ok && recheck.data.record_as).toBe("### Security re-check")
    await record(SECURITY_RECHECK)

    // The pass is done; the checks were recorded at this revision, so the judge is assigned.
    const judge = await verifyVerbCmd(f.ctx, "judge")
    expect(judge.ok && typeof judge.data.assignment).toBe("string")
  })

  test("the judge waits for the CLI's passing record of the project checks at this revision", async () => {
    const f = await verifyFixture(undefined, { checks: false })
    const first = await verifyVerbCmd(f.ctx, "judge")
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.data.assignment).toBeUndefined()
    expect(first.data.command).toBe("qualitylayer verify --json")
    // A red check never blocks the review: the judge is assigned and rules on it.
    await f.recordChecks(1)
    const red = await verifyVerbCmd(f.ctx, "judge")
    const redJudge = red.ok ? (red.data.helper as { role: string; id: string }) : null
    expect(redJudge?.role).toBe("judge")
    // Green at the current revision while that judge is out: asked again, no second judge starts.
    await f.recordChecks(0)
    const again = await verifyVerbCmd(f.ctx, "judge")
    expect(again.ok && again.data.already).toBe(true)
    expect(again.ok && again.data.helper).toBeUndefined()
    // That judge ended without a verdict: the judge on the green record.
    await reportProgress(f.ctx, redJudge?.id ?? "", "done")
    const judged = await verifyVerbCmd(f.ctx, "judge")
    expect(judged.ok && typeof judged.data.assignment).toBe("string")
    expect(judged.ok && (judged.data.helper as { role: string }).role).toBe("judge")
  })

  test("completed quality work cannot assign a judge on pre-fix suite inputs", async () => {
    const f = await verifyFixture()
    f.changeCode()
    const refused = await verifyVerbCmd(f.ctx, "judge")
    expect(refused.ok && refused.data.assignment).toBeUndefined()
    expect(refused.ok && refused.data.command).toBe("qualitylayer verify --json")
    await f.recordChecks()
    const current = await verifyVerbCmd(f.ctx, "judge")
    expect(current.ok && current.data.assignment).toBeString()
  })

  test("one judge passes the build: Verify turns to the person", async () => {
    const f = await verifyFixture()
    const passed = await f.judge(true)
    expect(passed.ok).toBe(true)
    if (!passed.ok) return
    expect(passed.data.phase).toBe("final")
    const task = await f.reload()
    expect(task.stage).toBe("verify")
    expect(await readVerifyMode(f.ctx, task)).toBe("yours")
  })

  test("security result directly inside <!-- quality-record:security --> satisfies the pass without repeating ### Security", () => {
    const emptySlot =
      "## Security\n\n<!-- quality-record:security -->\n\n<!-- /quality-record:security -->\n"
    expect(parseQualityPass(emptySlot).get("security")).toBeUndefined()

    const directResult =
      "## Security\n\n<!-- quality-record:security -->\n**Result:** done · nothing severe in the change\n<!-- /quality-record:security -->\n"
    const parsed = parseQualityPass(directResult).get("security")
    expect(parsed?.result).toBe("done · nothing severe in the change")
    expect(nextQualityOf(["security"], directResult)).toEqual({ kind: "judge" })
  })

  test("helper result marks a pending quality helper done so verify judge advances cleanly", async () => {
    const { helperCmd } = await import("../../src/cli/commands/helper.ts")
    const f = await verifyFixture(undefined, { quality: "none", trust: "user input" })
    const first = await stepBrief(f.ctx, "verify")
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const helper = first.data.helper as { id: string }
    const report = "### Security\n\n**Result:** done · nothing severe\n"
    const saved = await helperCmd(f.ctx, ["result", helper.id], async () => report)
    expect(saved.ok).toBe(true)
    // Helper is now marked done; recording its findings lets verify judge assign immediately.
    const path = join(f.task.dir, "agents/03-verify.md")
    await f.ctx.fs.writeFile(
      path,
      appendToSection(await f.ctx.fs.readFile(path), "Security", report),
    )
    const judge = await verifyVerbCmd(f.ctx, "judge")
    expect(judge.ok && typeof judge.data.assignment).toBe("string")
  })
})
