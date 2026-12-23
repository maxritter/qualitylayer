import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { resolvePreviewMetrics } = await import("../../src/ui/artifact/artifact-preview-metrics.ts")
const { fitScale, fitView, zoomInBounds } = await import("../../src/ui/reader/pan-zoom.ts")
const { embeddedDialogStyle } = await import("../../src/ui/reader/VisualParts.tsx")
const { diagramsOf } = await import("../../src/ui/steps/plan/plan-diagrams.ts")
const { reviewRecord } = await import("../../src/ui/steps/verify/record.ts")
const { SliceFlowGraph } = await import("../../src/ui/steps/verify/SliceFlowGraph.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

describe("step-page UI polish", () => {
  test("diagramsOf derives concise tab titles before a colon instead of duplicating long captions", () => {
    const md =
      "## Diagrams\n\n```mermaid\nflowchart LR\nA --> B\n```\n\nWhat changes: the agent replaces the supervisor and its subgraphs.\n"
    expect(diagramsOf(md)[0]?.title).toBe("What changes")
  })

  test("resolvePreviewMetrics prefers real HTML <title> over slug-derived title, while ignoring generic Artifact", () => {
    const real = resolvePreviewMetrics({
      section: undefined,
      layout: null,
      reported: false,
      artifact: {
        title: "Pr66 architecture board",
        file: "artifacts/pr66-architecture-board.html",
      } as never,
      title: undefined,
      htmlText: "<!doctype html><title>PR #66 architecture board</title>",
      path: "artifacts/pr66-architecture-board.html",
      room: 640,
    })
    expect(real.name).toBe("PR #66 architecture board")

    const generic = resolvePreviewMetrics({
      section: undefined,
      layout: null,
      reported: false,
      artifact: { title: "Settings", file: "artifacts/settings.html" } as never,
      title: undefined,
      htmlText: "<!doctype html><title>Artifact</title>",
      path: "artifacts/settings.html",
      room: 640,
    })
    expect(generic.name).toBe("Settings")
  })

  test("reviewRecord falls back when Why only contains an unfilled placeholder comment", () => {
    const rec = reviewRecord(
      {
        sections: [{ title: "Why", markdown: "## Why\n\n<!-- fill: one sentence -->\n" }],
      } as never,
      "Fixes PR #66 regressions across steps, charts, and PDF export.",
    )
    expect(rec.why).toBe("Fixes PR #66 regressions across steps, charts, and PDF export.")
  })

  test("SliceFlowGraph renders wave filter controls on multi-wave large tasks", () => {
    const slices = Array.from({ length: 6 }, (_, i) => ({
      n: i + 1,
      title: `Slice ${i + 1}`,
      summary: "",
      tasks: [],
      files: [],
      decisions: [],
      additions: 0,
      deletions: 0,
      commits: 0,
    }))
    const view = rtl.render(
      <SliceFlowGraph
        walk={{
          slices,
          columns: [
            [{ n: 1 }, { n: 2 }, { n: 3 }],
            [{ n: 4 }, { n: 5 }, { n: 6 }],
          ] as never,
        }}
      />,
    )
    expect(view.getByTestId("slice-flow-bar").textContent).toContain("6 steps")
    expect(view.getAllByTestId("slice-flow-wave").length).toBe(2)
    rtl.fireEvent.click(view.getByRole("button", { name: "Wave 1" }))
    expect(view.getAllByTestId("slice-flow-wave").length).toBe(1)
  })

  test("embeddedDialogStyle anchors fullscreen dialogs near the trigger inside tall iframes", () => {
    const base = { zIndex: 10 }
    expect(embeddedDialogStyle(false, undefined, base, { embedded: true, innerHeight: 9000 })).toBe(
      base,
    )
    expect(embeddedDialogStyle(true, undefined, base, { embedded: false, innerHeight: 9000 })).toBe(
      base,
    )
    expect(embeddedDialogStyle(true, undefined, base, { embedded: true, innerHeight: 900 })).toBe(
      base,
    )

    const fakeEl = { getBoundingClientRect: () => ({ top: 2400 }) } as unknown as HTMLElement
    const anchored = embeddedDialogStyle(true, { current: fakeEl }, base, {
      embedded: true,
      innerHeight: 9000,
    })
    expect(anchored).toEqual({
      zIndex: 10,
      top: "2352px",
      height: "min(760px, 88vh)",
      translate: "-50% 0",
    })
  })

  test("a wide graph fits its pane and zooms within bounds", () => {
    expect(fitScale({ width: 900, height: 360 }, { width: 400, height: 200 }, 24, 1)).toBe(1)
    const wideFit = fitView({ width: 800, height: 360 }, { width: 1400, height: 300 }, 1)
    expect(wideFit.scale).toBeLessThan(1)
    expect(wideFit.x).toBeGreaterThanOrEqual(20)
    const zoomed = zoomInBounds(
      wideFit,
      wideFit.scale * 1.5,
      { x: 400, y: 180 },
      {
        room: { width: 800, height: 360 },
        content: { width: 1400, height: 300 },
        maxScale: 1,
      },
    )
    expect(zoomed.scale).toBeGreaterThan(wideFit.scale)
  })
})
