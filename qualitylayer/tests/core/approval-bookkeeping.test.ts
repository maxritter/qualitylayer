// QualityLayer's own bookkeeping, written into a planning document after the Plan was approved, is
// not a change to the approved Plan: choosing where the questions are answered (Approve & start in
// a terminal) rewrote the identity file's `answers` field and the first `next` refused with a state
// mismatch that named the Plan while the Plan was clean in git. A real edit still refuses, and the refusal
// names the document and says what kind of change it was.

import { describe, expect, test } from "bun:test"
import { patchFrontmatter } from "../../src/core/docs/frontmatter.ts"
import { PLAN_GATE_DOCS } from "../../src/core/docs/schema.ts"
import { documentRevision, driftedDocuments, gateRevision } from "../../src/core/gate/revision.ts"
import { reconcile } from "../../src/core/task/reconcile.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import { taskBuild } from "../helpers/taskBuild.ts"

describe("the approved Plan and QualityLayer's bookkeeping", () => {
  test("where the questions are answered, set after the approval, does not move it", async () => {
    const w = await taskBuild()
    expect((await reconcile(w.ctx, w.task)).ok).toBe(true)
    // The run starts in a terminal after the Plan was approved: the field flips.
    await patchReadme(w.ctx, w.task, { answers: "terminal" })
    await patchReadme(w.ctx, w.task, { startup_owner: "84e3e98a20272a5f" })
    const checked = await reconcile(w.ctx, w.task)
    expect(checked.ok).toBe(true)
    await patchReadme(w.ctx, w.task, { answers: "app" })
    expect((await reconcile(w.ctx, w.task)).ok).toBe(true)
  })

  test("a task approved while the digest counted answers and startup_owner opens without a state mismatch", async () => {
    const w = await taskBuild()
    await patchReadme(w.ctx, w.task, { answers: "terminal", startup_owner: "84e3e98a20272a5f" })
    // The stamps an earlier build wrote: every field but QualityLayer's own state in the digest.
    for (const name of PLAN_GATE_DOCS)
      await w.write(
        name,
        patchFrontmatter(await w.read(name), {
          review_digest: await documentRevision(w.ctx, w.task, name, { legacy: true }),
          review_basis: await gateRevision(w.ctx, w.task, name, { legacy: true }),
        }),
      )
    const planStamp = (await w.read("01-plan.md")).match(/^review_digest: (\S+)/m)?.[1]
    expect(planStamp).toBe(await documentRevision(w.ctx, w.task, "01-plan.md", { legacy: true }))
    expect((await reconcile(w.ctx, w.task)).ok).toBe(true)
    expect(await driftedDocuments(w.ctx, w.task, "01-plan.md")).toEqual([])
    // Nothing derived from the stamp moves: the Plan's basis is the one the earlier build recorded.
    const basis = await gateRevision(w.ctx, w.task, "01-plan.md")
    expect(basis).toBe(await gateRevision(w.ctx, w.task, "01-plan.md", { legacy: true }))
    // A real edit of an old stamp still refuses.
    await w.write(
      "01-plan.md",
      `${await w.read("01-plan.md")}\nAn extra promise nobody approved.\n`,
    )
    expect((await reconcile(w.ctx, w.task)).ok).toBe(false)
  })

  test("a real edit to the Plan still refuses, and the refusal names the document and the lines", async () => {
    const w = await taskBuild()
    await w.write(
      "01-plan.md",
      `${await w.read("01-plan.md")}\nAn extra promise nobody approved.\n`,
    )
    const checked = await reconcile(w.ctx, w.task)
    expect(checked.ok).toBe(false)
    if (checked.ok) return
    expect(checked.error.message).toContain("01-plan.md changed since its approval")
    expect(checked.error.message).toContain("+ An extra promise nobody approved.")
  })

  test("a front-matter field the person owns still refuses, and the refusal names the document", async () => {
    const w = await taskBuild()
    await w.write("01-plan.md", patchFrontmatter(await w.read("01-plan.md"), { profile: "small" }))
    const checked = await reconcile(w.ctx, w.task)
    expect(checked.ok).toBe(false)
    if (checked.ok) return
    const message = checked.error.message
    expect(message).toContain("01-plan.md changed since its approval")
    expect(message).toContain("front matter")
  })

  test("a 12.0.0 approval whose answers already flipped before the upgrade still opens; a real edit does not", async () => {
    // 12.0.0 counted `answers` in the stamp and its Copy prompt rewrote it after the approval
    // (feedback #27): the stamp still describes the approved documents.
    const w = await taskBuild()
    await patchReadme(w.ctx, w.task, { answers: "app" })
    for (const name of PLAN_GATE_DOCS)
      await w.write(
        name,
        patchFrontmatter(await w.read(name), {
          review_digest: await documentRevision(w.ctx, w.task, name, { legacy: true }),
          review_basis: await gateRevision(w.ctx, w.task, name, { legacy: true }),
        }),
      )
    expect((await reconcile(w.ctx, w.task)).ok).toBe(true)
    await patchReadme(w.ctx, w.task, { answers: "terminal" })
    expect((await reconcile(w.ctx, w.task)).ok).toBe(true)
    await w.write("01-plan.md", patchFrontmatter(await w.read("01-plan.md"), { profile: "small" }))
    expect((await reconcile(w.ctx, w.task)).ok).toBe(false)
  })
})
