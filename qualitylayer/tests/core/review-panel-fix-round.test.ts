// A Plan's review panel after its first fix round: a panel nobody answered, and a reviewer whose
// whole review is a BLOCK. No process starts here: answers are written as the reviewers write them.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { planReviewState } from "../../src/core/pages/plan-state.ts"
import type { PageState } from "../../src/core/pages/render.ts"
import { planSections } from "../../src/core/pages/sections/plan.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { type MemberAnswer, type PanelSeat, runPanel } from "../../src/core/review/panel.ts"
import { createTask } from "../../src/core/task/store.ts"
import { reviewOf } from "../../src/ui/steps/plan/plan-reviews.ts"
import { memCtx } from "../helpers/memCtx.ts"

const CODEX: PanelSeat = { by: "codex", name: "Codex", model: "gpt-6.1-sol" }
const GROK: PanelSeat = { by: "grok", name: "Grok", model: "grok-4.7" }
const PI: PanelSeat = { by: "pi", name: "Pi", model: "pi-2" }

const said = (answer: string): MemberAnswer => ({ good: true, timedOut: false, answer, reason: "" })

describe("a panel nobody answered", () => {
  // Every member ran out of time in round one. Rejects: a label built as `Review panel · <names>`
  // that leaves a dangling separator, so the Reviews text loses its bold label on the page.
  test("names no one, and its Reviews text reads back with its label", async () => {
    const mem = memCtx({ env: { CLAUDE_CODE_SESSION_ID: "s" } })
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    const task = await createTask(mem.ctx, repo.data, "Orders")
    await mem.ctx.fs.writeFile(
      join(task.runtimeDir, "review-plan.json"),
      JSON.stringify({
        point: "plan",
        by: "codex",
        name: "Codex, Grok and Pi",
        model: "gpt-6.1-sol",
        started: 1,
        state: "timed_out",
        panel: {
          round: 1,
          members: [CODEX, GROK, PI].map((seat) => ({ ...seat, round1: "timed_out" })),
        },
      }),
    )
    const state = await planReviewState(mem.ctx, task)
    expect(state?.label).toBe("Review panel")
    const text = planSections.reviews?.({ planReview: state } as PageState, {
      name: "reviews",
      args: [],
    })
    expect(text).toBe("**Review panel** · ran out of time; no findings.")
    expect(reviewOf(text ?? "")).toMatchObject({
      label: "Review panel",
      summary: "ran out of time; no findings.",
    })
  })
})

describe("a reviewer whose whole review is a BLOCK", () => {
  // Codex blocks the Plan and lists nothing; Grok and Pi approve. Rejects: a check for "no review"
  // that wants a numbered finding (the BLOCK would be retried, then dropped), and a merge that
  // loses the BLOCK, so the panel approves a Plan one reviewer blocked.
  test("is a review, and its reason is the panel's first finding for the others to answer", async () => {
    const briefs: string[] = []
    const result = await runPanel([CODEX, GROK, PI], {
      run: async (seat, round, findings) => {
        if (round === 2) briefs.push(`${seat.by}:${findings ?? ""}`)
        if (round === 1)
          return said(seat.by === "codex" ? "BLOCK: the Plan deletes every saved task." : "APPROVE")
        return said(seat.by === "codex" ? "" : "1: AGREE")
      },
      save: async () => {},
      progress: async () => {},
    })
    expect(result.kind).toBe("panel")
    if (result.kind !== "panel") return
    expect(result.verdict).toBe("REVISE: 1 item")
    expect(result.text).toContain("1. Blocks the Plan: the Plan deletes every saved task.")
    expect(result.text).toContain("Panel: all · Codex, Grok, Pi")
    // Only Grok and Pi have another reviewer's finding to answer.
    expect(briefs.map((b) => b.split(":")[0]).sort()).toEqual(["grok", "pi"])
    expect(result.members.map((m) => m.round1)).toEqual(["done", "done", "done"])
  })
})
