// A Plan with no Done means step: untouched, or with its criteria under another heading. Nothing is
// refused; the draft, `next` and the files say that nothing proves the outcome, and no reply says it
// passed. A Plan with steps reads as before.
import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { messageOf } from "#engine"
import { checksGap } from "../../src/core/checks.ts"
import { draftPlan } from "../../src/core/gate/draft.ts"
import { compass } from "../../src/core/next/compass.ts"
import { acceptanceMarkdown } from "../../src/core/pages/sections/review-format.ts"
import { fixRoundText } from "../../src/core/pages/sections/verify.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { planProofWarnings } from "../../src/core/plan-proof.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { createTask, type Task } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { replaceBody, TASK_PLAN } from "../helpers/taskDocs.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

/** The fixture's Plan with its criteria under a heading QualityLayer does not read. */
const ELSEWHERE = TASK_PLAN.replace("## Done means", "## Acceptance criteria")

async function planned(plan: string | null) {
  const mem = memCtx({ env: { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: "session-a" } })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("no repo")
  const task = await createTask(mem.ctx, repo.data, "add a --version flag")
  await bindSession(mem.ctx, task)
  const file = join(task.dir, "01-plan.md")
  if (plan !== null) await mem.fs.writeFile(file, replaceBody(await mem.fs.readFile(file), plan))
  const drafted = await draftPlan(mem.ctx, task)
  if (!drafted.ok) throw new Error(drafted.error.message)
  const next = await compass(mem.ctx)
  if (!next.ok) throw new Error(next.error.message)
  return { drafted: drafted.data, next: next.data }
}

const NO_STEP = "has no Done means step"

describe("the draft and next", () => {
  test("criteria under another heading: drafted, not called valid, and next says it", async () => {
    const { drafted, next } = await planned(ELSEWHERE)
    expect(drafted.warnings.map((w) => w.rule)).toContain("done-means-step")
    expect(drafted.message).toContain(NO_STEP)
    expect(drafted.message).not.toContain("valid")
    expect(drafted.then_do).toBe("qualitylayer gate open plan")
    expect(next.message).toContain(NO_STEP)
  })

  test("a Plan with steps is drafted and valid, and next says nothing of it", async () => {
    const { drafted, next } = await planned(TASK_PLAN)
    expect(drafted.warnings.filter((w) => w.rule === "done-means-step")).toEqual([])
    expect(drafted.message).toContain("is drafted and valid.")
    expect(next.message).not.toContain(NO_STEP)
  })

  test("an untouched template names the notes that still stand", () => {
    const template =
      "# T\n\n## Summary\n\n<!-- fill: one line -->\n\n## Done means\n\n<!-- fill: x -->\n"
    const warnings = planProofWarnings(template)
    expect(warnings.map((w) => [w.rule, w.line])).toEqual([
      ["plan-unwritten", 5],
      ["done-means-step", 1],
    ])
    expect(warnings[0]?.message).toStartWith("2 of the template's notes")
  })
})

describe("no word says passed without a proof", () => {
  const task = { slug: "t" } as Task
  const built = { stage: "implement", started: true, unticked: 0, unproven: 0 } as const

  test("Implement and Verify say that nothing proves the outcome", () => {
    expect(messageOf(task, built)).toContain("every Done means step ran green")
    const implement = messageOf(task, { ...built, noStep: true })
    expect(implement).toContain(NO_STEP)
    expect(implement).not.toContain("green")
    const yours = messageOf(task, { stage: "verify", mode: "yours", noStep: true })
    expect(yours).toContain(NO_STEP)
    expect(yours).not.toContain("passed")
    expect(messageOf(task, { stage: "verify", mode: "yours" })).toContain("every point passed")
  })

  test("the Verify files say it too", () => {
    expect(acceptanceMarkdown({ run: null, steps: [] } as never)).toContain(NO_STEP)
    expect(fixRoundText([], 0)).toBe("Nothing to fix.")
    expect(fixRoundText([], 2)).toBe("Nothing to fix: every point passes.")
  })
})

test("a Plan that names no project check gets the move that adds one, not another run", async () => {
  const f = await verifyFixture(undefined, { checks: false })
  const file = join(f.task.dir, "agents", "01-plan.md")
  const plan = await f.ctx.fs.readFile(file)
  await f.ctx.fs.writeFile(file, plan.replace(/^\*\*Project checks:\*\*.*$/m, ""))
  const gap = await checksGap(f.ctx, f.task)
  expect(gap).toStartWith("the Plan names no project check to run. Name one in backticks after")
  expect(gap).toContain("qualitylayer plan amend --by agent")
})
