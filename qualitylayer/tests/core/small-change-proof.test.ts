// A change no fresh reviewer is due for is proven by its recorded checks: a step's latest green run on
// the code as it stands. `next`, the pull request text, the page's rows and the checklist read the same
// proof. A red run, an older one and a run of a step amended since prove nothing.
import { afterEach, describe, expect, test } from "bun:test"
import { verifyCmd } from "../../src/cli/commands/verify.ts"
import { shellRunner } from "../../src/core/checks.ts"
import type { ProofStep } from "../../src/core/docs/proof-list.ts"
import { buildRevision } from "../../src/core/gate/revision.ts"
import { compass } from "../../src/core/next/compass.ts"
import { runStep } from "../../src/core/next/steps.ts"
import { codeMarkdown } from "../../src/core/pages/sections/review.ts"
import { acceptanceMarkdown } from "../../src/core/pages/sections/review-format.ts"
import { pageState } from "../../src/core/pages/state.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { acceptanceAsRun } from "../../src/core/review/screens-acceptance.ts"
import { recordEvidence } from "../../src/core/review/screens-store.ts"
import { greenChecks, proofByChecks, type StepRun } from "../../src/core/step-proof.ts"
import { appendEvent, createTask, patchReadme } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { PNG } from "../helpers/images.ts"
import { replaceBody, TASK_PLAN } from "../helpers/taskDocs.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const repos: TmpRepo[] = []
afterEach(async () => {
  for (const repo of repos.splice(0)) await repo.cleanup()
})

async function smallChange() {
  const repo = await tmpRepo()
  repos.push(repo)
  const ctx = realCtx({ cwd: repo.repo, env: { ...process.env, ...repo.env } })
  const bound = await resolveRepo(ctx)
  if (!bound.ok) throw new Error(bound.error.message)
  const task = await createTask(ctx, bound.data, "small helper tweak", { type: "feature" })
  const plan = `${task.dir}/01-plan.md`
  await ctx.fs.writeFile(plan, replaceBody(await ctx.fs.readFile(plan), TASK_PLAN))
  const base = (await repo.git(["rev-parse", "HEAD"])).trim()
  await patchReadme(ctx, task, { stage: "verify", profile: "small", base })
  await appendEvent(ctx, task, { event: "tasks_complete", from: "implement", to: "verify" })
  const verified = { ...task, stage: "verify" as const }
  const verify = async () => {
    const reply = await verifyCmd(ctx, ["--no-formal"])
    if (!reply.ok) throw new Error(reply.error.message)
    return reply.data as { next?: string; note?: string; unproven?: string[] }
  }
  const next = async () => {
    const reply = await compass(ctx, task.slug)
    return reply.ok ? reply.data.message : reply.error.message
  }
  return { ctx, repo, task: verified, verify, next }
}

describe("a small change without a reviewer", () => {
  test("green checks prove its steps, and every surface says so", async () => {
    const f = await smallChange()
    const before = await f.verify()
    expect(before.unproven).toEqual(["A1", "A2"])
    expect(before.next).toBe("qualitylayer check step A1 -- <program> <args…>")
    expect(before.note).toContain("qualitylayer check step A1 --")
    expect(await f.next()).toContain("No green check proves A1 and A2 on this code")

    await runStep(f.ctx, f.task, "A1", "true")
    const half = await pageState(f.ctx, f.task, { includeWalkthrough: false })
    expect(half.proof.map((row) => row.status)).toEqual(["passed", "checking"])
    expect(half.proof[0]?.proof).toBe("Proven by `true`.")
    expect(acceptanceMarkdown(await acceptanceAsRun(f.ctx, f.task))).toContain(
      "No fresh reviewer judged these steps: the change is small.",
    )

    await runStep(f.ctx, f.task, "A2", "true")
    const acceptance = await acceptanceAsRun(f.ctx, f.task)
    expect(acceptance.steps.map((step) => step.check?.command)).toEqual(["true", "true"])
    expect(acceptance.steps[0]?.evidence).toEqual([{ file: "records/step-A1.txt", kind: "output" }])
    const text = acceptanceMarkdown(acceptance)
    expect(text).toContain("Each step passed a recorded check on this code")
    expect(text).toContain("checked with `true`")
    const { proof } = await pageState(f.ctx, f.task, { includeWalkthrough: false })
    const points = proof.map((row) => ({ ...row, evidence: [] }))
    const view = { points, acceptance, totals: { commits: 0 } } as unknown as Parameters<
      typeof codeMarkdown
    >[0]
    expect(codeMarkdown(view, undefined)).toBe("All 2 points pass")
    // Proven, and still the agent's: it hands the change over.
    expect(await f.next()).toContain("`qualitylayer verify judge` turns the review to the person")
    expect((await f.verify()).unproven).toBeUndefined()
    expect(await f.next()).toContain("every Done means step has a green check on this code")

    // Red after green, then code that moved: neither leaves a proof standing.
    await runStep(f.ctx, f.task, "A2", "false")
    expect((await proofByChecks(f.ctx, f.task))?.open).toEqual(["A2"])
    await runStep(f.ctx, f.task, "A2", "true")
    await f.ctx.fs.writeFile(`${f.repo.repo}/later.txt`, "one more\n")
    expect(await proofByChecks(f.ctx, f.task)).toBeNull()
    const moved = await f.next()
    expect(moved).toContain("changed since the checks passed")
    expect(moved).not.toContain("every point passed")
    // The checks run again on the code as it is now, and then ask for the steps on it.
    expect((await f.verify()).unproven).toEqual(["A1", "A2"])
  })

  test("a step shows the pictures the build took of this same code, before the check's output", async () => {
    const f = await smallChange()
    await f.verify()
    const picture = async (run: string) =>
      recordEvidence(
        f.ctx,
        f.task,
        {
          run,
          mode: "scripted",
          step: "A1",
          kind: "picture",
          buildRevision: await buildRevision(f.ctx, f.task),
        },
        PNG,
      )
    const first = await picture("built-1")
    const steps = async () => (await acceptanceAsRun(f.ctx, f.task)).steps
    for (const step of ["A1", "A2"]) await runStep(f.ctx, f.task, step, "true")
    const output = { file: "records/step-A1.txt", kind: "output" as const }
    expect((await steps())[0]?.evidence).toEqual([{ file: first.file, kind: "picture" }, output])
    expect((await steps())[1]?.evidence).toHaveLength(1)
    // Code that moved on: its old picture proves nothing of it, the next one does.
    await f.ctx.fs.writeFile(`${f.repo.repo}/later.txt`, "one more\n")
    await f.verify()
    for (const step of ["A1", "A2"]) await runStep(f.ctx, f.task, step, "true")
    expect((await steps())[0]?.evidence).toEqual([output])
    const second = await picture("built-2")
    expect((await steps())[0]?.evidence).toEqual([{ file: second.file, kind: "picture" }, output])
  })

  test("a check proves nothing of code that changed while it ran", async () => {
    const f = await smallChange()
    const file = `${f.repo.repo}/src/main.ts`
    await f.ctx.fs.writeFile(file, "before\n")
    await f.verify()
    // Someone edits the file between the command's look at it and its end.
    const ran = await runStep(
      f.ctx,
      f.task,
      "A1",
      "grep -q before src/main.ts",
      async (...args) => {
        const result = await shellRunner(...args)
        await f.ctx.fs.writeFile(file, "after\n")
        return result
      },
    )
    expect(ran.ok && ran.data.note).toContain("The code changed while this ran")
    expect((await f.verify()).unproven).toEqual(["A1", "A2"])
    await runStep(f.ctx, f.task, "A1", "grep -q after src/main.ts")
    expect((await f.verify()).unproven).toEqual(["A2"])
  })

  test("where a reviewer is due, a green check proves nothing by itself", async () => {
    const f = await smallChange()
    await runStep(f.ctx, f.task, "A1", "true")
    expect(await proofByChecks(f.ctx, f.task)).toBeNull()
    expect((await acceptanceAsRun(f.ctx, f.task)).steps[0]?.check).toBeUndefined()
  })
})

test("only the latest green run of the step as it reads now, on this code, counts", () => {
  const step = { id: "A1", text: "Run it" } as ProofStep
  const run = (patch: Partial<StepRun>): StepRun => ({
    step: "A1",
    command: "true",
    exit: 0,
    at: 1,
    revision: "now",
    log: "records/step-A1.txt",
    asked: "Run it",
    ...patch,
  })
  const proven = (...runs: StepRun[]) => greenChecks([step], runs, "now").has("A1")
  expect(proven(run({}))).toBe(true)
  expect(proven(run({ asked: undefined }))).toBe(true)
  expect(proven(run({ revision: "before" }))).toBe(false)
  expect(proven(run({ revision: null }))).toBe(false)
  expect(proven(run({ asked: "Run it twice" }))).toBe(false)
  expect(proven(run({}), run({ exit: 1, at: 2 }))).toBe(false)
  expect(proven(run({ exit: 1 }), run({ at: 2 }))).toBe(true)
})
