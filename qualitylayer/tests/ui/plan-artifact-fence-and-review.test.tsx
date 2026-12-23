import { afterAll, afterEach, describe, expect, test } from "bun:test"
import type { PageState, PlanReviewState } from "../../src/core/pages/render.ts"
import { designReviewedText, reviewedByText } from "../../src/core/pages/sections/plan.ts"
import { planPictureRefs } from "../../src/core/plan-assets.ts"
import { interfaceOf } from "../../src/ui/steps/plan/plan-items.ts"
import { reviewOf } from "../../src/ui/steps/plan/plan-reviews.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ReviewBlock } = await import("../../src/ui/steps/plan/ReviewBlock.tsx")
const { GalleryTabs } = await import("../../src/ui/step-page/kit/GalleryTabs.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

describe("Plan Interface artifact fences, ReviewBlock auto-incorporation, and Diagrams dedup", () => {
  test("fenced ```artifact blocks parse as live artifact references in interfaceOf and planPictureRefs", () => {
    const md = [
      "## Interface",
      "",
      "### Before and after: Card dialog, preflight states, and parallel Board overview",
      "",
      "```artifact",
      "artifacts/board-target-machine.html",
      "```",
      "",
      "Interactive before/after states.",
    ].join("\n")

    const items = interfaceOf(md, () => undefined)
    expect(items).toHaveLength(1)
    expect(items[0]?.artifact).toBe("artifacts/board-target-machine.html")
    expect(items[0]?.code).toBeNull()
    expect(items[0]?.title).toBe(
      "Before and after: Card dialog, preflight states, and parallel Board overview",
    )
    expect(planPictureRefs(md)).toEqual(["artifacts/board-target-machine.html"])
  })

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

  test("Diagrams gallery omits duplicate figure heading when multiple tabs are shown, keeps it for single item", () => {
    const many = rtl.render(
      <GalleryTabs
        named
        collection="diagrams"
        label="Diagrams"
        tabs={[
          {
            id: "d1",
            icon: <span />,
            label: "Remote ticket dispatch and live status sync",
            panel: <div>diagram 1</div>,
          },
          {
            id: "d2",
            icon: <span />,
            label: "Git preflight and checkout matching",
            panel: <div>diagram 2</div>,
          },
        ]}
      />,
    )
    expect(many.container.querySelectorAll(".gal-figure-name")).toHaveLength(0)
    many.unmount()

    const one = rtl.render(
      <GalleryTabs
        named
        collection="diagrams"
        label="Diagrams"
        tabs={[
          {
            id: "d1",
            icon: <span />,
            label: "Single diagram",
            panel: <div>diagram 1</div>,
          },
        ]}
      />,
    )
    expect(one.container.querySelectorAll(".gal-figure-name")).toHaveLength(1)
    expect(one.container.querySelector(".gal-figure-name h3")?.textContent).toBe("Single diagram")
  })
})
