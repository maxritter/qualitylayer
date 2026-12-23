import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { planPictureRefs } from "../../src/core/plan-assets.ts"
import { interfaceOf } from "../../src/ui/steps/plan/plan-items.ts"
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

  test("a review that has not answered offers nothing to open", () => {
    for (const summary of ["Codex is reviewing", "did not complete"]) {
      const view = rtl.render(
        <ReviewBlock
          review={{ label: "Second opinion · Codex, GPT-6.3 Astra", summary, findings: [] }}
        />,
      )
      expect(view.queryByRole("button", { name: "Full review" })).toBeNull()
      view.unmount()
    }
    const passed = rtl.render(
      <ReviewBlock
        review={{
          label: "Second opinion · Codex, GPT-6.3 Astra",
          summary: "nothing found",
          findings: [],
        }}
      />,
    )
    expect(passed.getByRole("button", { name: "Full review" })).toBeTruthy()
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
