import { afterAll, afterEach, describe, expect, test } from "bun:test"
import type { PageState, PlanReviewState } from "../../src/core/pages/render.ts"
import { designReviewedText, reviewedByText } from "../../src/core/pages/sections/plan.ts"
import { reviewOf } from "../../src/ui/steps/plan/plan-reviews.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ReviewBlock } = await import("../../src/ui/steps/plan/ReviewBlock.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

describe("Plan Interface artifact fences, ReviewBlock auto-incorporation, and Diagrams dedup", () => {
  test("ReviewBlock shows an idle pending count without a manual Send findings button", () => {
    const view = rtl.render(
      <ReviewBlock
        taskId="repo~demo"
        review={{
          label: "Second opinion · Claude Code, Opus 5.5",
          summary: "4 findings",
          findings: [
            { what: "Missing baseRef check", answer: "not answered yet" },
            { what: "Race on SSE reconnect", answer: "not answered yet" },
          ],
        }}
      />,
    )
    expect(view.getByTestId("review-status-pill").textContent).toBe("2 pending")
    expect(view.queryByTestId("review-send-findings")).toBeNull()
    expect(view.getByRole("button", { name: "Full review" })).toBeTruthy()
  })

  test("the full review opens however the review ended, and not while it runs", () => {
    const label = "Second opinion · Codex, GPT-6.3 Astra"
    const base = { label, verdict: null, findings: [] }
    const draw = (planReview: PlanReviewState, running?: boolean) => {
      rtl.cleanup()
      // The words QualityLayer writes into the Plan, read back as the page reads them.
      const review = reviewOf(reviewedByText({ planReview } as PageState) ?? "")
      if (review === null) throw new Error("no review line")
      const view = rtl.render(<ReviewBlock review={review} running={running} />)
      return {
        opens: view.queryByRole("button", { name: "Full review" }) !== null,
        pill: view.getByTestId("review-status-pill").textContent,
      }
    }
    expect(draw({ ...base, state: "running" })).toEqual({ opens: false, pill: "Reviewing…" })
    expect(draw({ ...base, state: "running", round: 2 }).opens).toBe(false)
    expect(draw({ ...base, state: "done", verdict: "APPROVE" }).opens).toBe(true)
    expect(draw({ ...base, state: "done", verdict: "REVISE: 1 items" }).opens).toBe(true)
    expect(draw({ ...base, state: "failed", reason: "Codex stopped while running" })).toEqual({
      opens: true,
      pill: "Codex stopped while running.",
    })
    expect(draw({ ...base, state: "timed_out" })).toEqual({
      opens: true,
      pill: "ran out of time; no findings.",
    })
    // The review's record is ahead of the document.
    expect(draw({ ...base, state: "done", verdict: "APPROVE" }, true).opens).toBe(false)
    const design = reviewOf(
      designReviewedText({ designReview: { findings: 0 } } as PageState) ?? "",
    )
    if (design === null) throw new Error("no design line")
    rtl.cleanup()
    expect(
      rtl.render(<ReviewBlock review={design} />).queryByRole("button", { name: "Full review" }),
    ).toBeNull()
  })
})
