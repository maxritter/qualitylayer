// A task in Verify in an in-memory repository: its Plan approved, the change made, and, once a
// reviewer answered, the person's review open. For the suites about the approval of a finished change.

import { join } from "node:path"
import { writeConfig } from "../../src/core/config.ts"
import { doneMeansOf } from "../../src/core/docs/done-means.ts"
import { patchFrontmatter } from "../../src/core/docs/frontmatter.ts"
import { filesNow, keepReviews, type Review } from "../../src/core/done/reviews.ts"
import { handIn, reviewNamed } from "../../src/core/done/reviews-record.ts"
import { writeBaseline } from "../../src/core/gate/baseline.ts"
import { ensureFinalReview } from "../../src/core/gate/gate.ts"
import { approvalFields, documentRevision } from "../../src/core/gate/revision.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { ensureDraftDescription } from "../../src/core/ship/closing-record.ts"
import { advance } from "../../src/core/task/machine.ts"
import { appendEvent, createTask, loadTask, patchReadme } from "../../src/core/task/store.ts"
import { recordProven } from "../../src/core/verification.ts"
import { memCtx } from "./memCtx.ts"
import { planWithDoneMeans, replaceBody, TASK_PLAN } from "./taskDocs.ts"

export type VerifyFixtureOptions = {
  /** The points of Done means, in place of the fixture's two. */
  points?: string[]
  env?: Record<string, string>
}

const CHANGED = "src/main.ts"

export async function verifyFixture({ points, env }: VerifyFixtureOptions = {}) {
  const mem = memCtx({
    ...(env ? { env } : {}),
    gitRun: (args) => {
      const said = (stdout: string) => ({ code: 0, stdout, stderr: "" })
      if (args[0] === "ls-files") return said(args.includes("--cached") ? `${CHANGED}\0` : "")
      if (args[0] === "check-ignore") return { code: 1, stdout: "", stderr: "" }
      if (args[0] === "rev-parse") return said("head\n")
      if (args[0] === "diff" && args.includes("--name-only"))
        return said(`${CHANGED}${args.includes("-z") ? "\0" : "\n"}`)
      if (args[0] === "diff" && args.includes("--quiet"))
        return { code: args.includes("HEAD") ? 1 : 0, stdout: "", stderr: "" }
      return undefined
    },
  })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  await writeConfig(mem.ctx, { independentReview: { enabled: true, mode: "always" } })
  await mem.ctx.fs.writeFile(join(mem.repoRoot, CHANGED), "version()\n")
  const made = await createTask(mem.ctx, repo.data, "Add a --version flag", {
    type: "feature",
    answers: "app",
  })
  await patchReadme(mem.ctx, made, { base: "base" })
  const reload = async () => {
    const task = await loadTask(mem.ctx, repo.data, made.slug)
    if (!task) throw new Error("task missing")
    return task
  }
  const plan = join(made.dir, "01-plan.md")
  await mem.ctx.fs.writeFile(
    plan,
    replaceBody(
      await mem.ctx.fs.readFile(plan),
      points === undefined ? TASK_PLAN : planWithDoneMeans(points),
    ),
  )
  for (const event of ["gate_approved", "tasks_complete"] as const) {
    const advanced = await advance(mem.ctx, await reload(), event)
    if (!advanced.ok) throw new Error(`advance ${event}: ${advanced.error.message}`)
  }
  const task = await reload()
  // The Plan's gate approves the Plan file, as the gate does.
  await mem.ctx.fs.writeFile(
    plan,
    patchFrontmatter(await mem.ctx.fs.readFile(plan), {
      status: "approved",
      approved: true,
      review_digest: await documentRevision(mem.ctx, task, "01-plan.md"),
      ...(await approvalFields(mem.ctx, task, "01-plan.md")),
    }),
  )
  await writeBaseline(mem.ctx, task)

  /** A fresh reviewer reads the change and hands in `answer`; by default every point passes. */
  const reviewed = async (answer?: string) => {
    const now = await reload()
    const asked = (await doneMeansOf(mem.ctx, now)).map(({ n, outcome }) => ({ n, outcome }))
    const review: Review = {
      ...{ id: crypto.randomUUID(), seat: "independent", round: 1, helper: "j1-fixture" },
      at: mem.clock.now(),
      files: await filesNow(mem.ctx, now),
      points: asked,
    }
    await keepReviews(mem.ctx, now, [review])
    const named = await reviewNamed(mem.ctx, now, review.id)
    if (named === null) throw new Error("the review is not on record")
    const passed = `${asked.map(({ n }) => `${n} pass: seen on the built binary`).join("\n")}\nbugs: none`
    const kept = await handIn(mem.ctx, now, named, answer ?? passed)
    if (!kept.ok) throw new Error(kept.error.message)
  }

  /** Nothing is missing: the pass is recorded and the person's review opens, as `done` opens it. */
  const inReview = async (answer?: string) => {
    await reviewed(answer)
    const now = await reload()
    await recordProven(mem.ctx, now, true)
    await appendEvent(mem.ctx, now, { event: "verify_result", passed: true, iteration: 1 })
    await ensureFinalReview(mem.ctx, now)
    await ensureDraftDescription(mem.ctx, now)
    return reload()
  }

  return { ...mem, task, reload, reviewed, inReview }
}
