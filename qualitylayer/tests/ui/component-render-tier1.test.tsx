import { afterAll, afterEach, describe, expect, test } from "bun:test"
import type { ComponentIntent, RenderNode } from "../../src/factory-contracts.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const {
  Tier1Block,
  evaluateWhen,
  formatRenderValue,
  isSafeGallerySrc,
  renderTier1ToMarkdown,
  resolvePointer,
} = await import("../../src/ui/components-protocol/index.ts")

afterEach(() => {
  rtl.cleanup()
})
afterAll(() => unmountDom(rtl))

describe("RFC 6901 JSON Pointer & value formatting", () => {
  test("resolves nested paths, escaped tokens (~0, ~1), and blocks prototype keys", () => {
    const data = {
      "a/b": { "c~d": ["zero", { score: 42 }] },
    }
    expect(resolvePointer(data, "")).toEqual(data)
    expect(resolvePointer(data, "/a~1b/c~0d/1/score")).toBe(42)
    expect(resolvePointer(data, "/a~1b/c~0d/0")).toBe("zero")
    expect(resolvePointer(data, "/__proto__/polluted")).toBeUndefined()
    expect(resolvePointer(data, "/constructor/name")).toBeUndefined()
    expect(resolvePointer(data, "/prototype")).toBeUndefined()
    expect(resolvePointer(data, "no-leading-slash")).toBeUndefined()
  })

  test("evaluates `when` pointers and formats all 9 RenderValueFormat variants", () => {
    const data = { empty: [], ok: true, zero: 0, text: "hi" }
    expect(evaluateWhen(data, undefined)).toBe(true)
    expect(evaluateWhen(data, "/ok")).toBe(true)
    expect(evaluateWhen(data, "/text")).toBe(true)
    expect(evaluateWhen(data, "/empty")).toBe(false)
    expect(evaluateWhen(data, "/zero")).toBe(false)
    expect(evaluateWhen(data, "/missing")).toBe(false)

    expect(formatRenderValue(12345, "number")).toBe("12,345")
    for (const unknown of ["valueOf", "toString", "constructor"])
      expect(formatRenderValue(42, unknown as "number")).toBe("42")
    expect(formatRenderValue(0.84, "percent")).toBe("84%")
    expect(formatRenderValue(450, "duration-ms")).toBe("450 ms")
    expect(formatRenderValue(2500, "duration-ms")).toBe("2.5 s")
    expect(formatRenderValue(2048, "bytes")).toBe("2.0 KiB")
    expect(formatRenderValue("2026-12-20T00:00:00Z", "date")).toBe("2026-12-20")
    expect(formatRenderValue("src/app.ts", "file")).toBe("src/app.ts")
    expect(formatRenderValue("passed", "state")).toBe("passed")
    expect(formatRenderValue("npm test", "code")).toBe("npm test")
  })

  test("blocks unsafe gallery image URLs while allowing safe data:image and relative paths", () => {
    expect(isSafeGallerySrc("data:image/png;base64,iVBORw0KGgo=")).toBe(true)
    expect(isSafeGallerySrc("assets/before.png")).toBe(true)
    expect(isSafeGallerySrc("javascript:alert(1)")).toBe(false)
    expect(isSafeGallerySrc("https://evil.example/tracker.png")).toBe(false)
    expect(isSafeGallerySrc("../../etc/passwd.png")).toBe(false)
    expect(isSafeGallerySrc("/abs/path.png")).toBe(false)
  })
})

describe("Tier1Block — all 14 native primitives & graceful fallback", () => {
  const fullData = {
    summary: "Harmonizes enrollment counts across cohorts.\n\nPreserves existing filters.",
    meta: { owner: "Data team", status: "passed", file: "src/cohort.ts" },
    bullets: ["Zero breaking changes", "Deterministic query"],
    steps: [{ text: "Parse filter" }, { text: "Verify totals" }],
    rows: [
      { id: "r1", path: "src/cohort.ts", delta: 42, status: "passed" },
      { id: "r2", path: "src/report.ts", delta: 12, status: "warn" },
    ],
    cards: [{ id: "c1", title: "Cohort A", body: "Active baseline", count: 120 }],
    checks: [
      { label: "Unit tests", state: "passed", note: "18/18 green" },
      { label: "Manual sign-off", state: "pending", note: "Waiting on review" },
    ],
    diff: "@@ -1,2 +1,2 @@\n-oldValue()\n+newValue()",
    metrics: { coverage: 0.94, latency: 320, size: 4096 },
    diagram: "flowchart LR\n  A[Plan] --> B[Verify]",
    callout: "Requires checkout-scoped approval before running local commands.",
    images: [
      {
        src: "data:image/png;base64,iVBORw0KGgo=",
        caption: "Light capture",
        theme: "light",
      },
      {
        src: "https://evil.example/blocked.png",
        caption: "Blocked remote",
      },
    ],
    hiddenFlag: false,
  }

  const all14Tree: RenderNode[] = [
    { as: "text", title: "Overview", from: "/summary" },
    {
      as: "key-rows",
      from: "/meta",
      rows: [
        { label: "Owner", field: "owner" },
        { label: "State", field: "status", format: "state" },
        { label: "File", field: "file", format: "file" },
      ],
    },
    { as: "bullets", from: "/bullets" },
    { as: "numbered", from: "/steps", field: "text" },
    {
      as: "table",
      from: "/rows",
      rowId: "id",
      columns: [
        { label: "File", field: "path", format: "file" },
        { label: "Delta", field: "delta", format: "number", align: "end" },
        { label: "State", field: "status", format: "state" },
      ],
    },
    {
      as: "cards",
      from: "/cards",
      rowId: "id",
      card: {
        title: "title",
        body: "body",
        icon: "database",
        meta: [{ label: "Count", field: "count", format: "number" }],
      },
    },
    {
      as: "checklist",
      from: "/checks",
      item: { label: "label", state: "state", note: "note" },
    },
    { as: "diff", from: "/diff", mode: "unified" },
    {
      as: "metrics-strip",
      from: "/metrics",
      metrics: [
        { label: "Coverage", field: "coverage", format: "percent", icon: "shield-check" },
        { label: "Latency", field: "latency", format: "duration-ms", icon: "clock" },
        { label: "Bundle", field: "size", format: "bytes" },
      ],
    },
    { as: "diagram", from: "/diagram", syntax: "mermaid" },
    { as: "callout", from: "/callout", tone: "warn", icon: "shield" },
    {
      as: "gallery",
      from: "/images",
      item: { src: "src", caption: "caption", theme: "theme" },
    },
    {
      as: "fold",
      label: "Extra detail",
      open: true,
      children: [{ as: "text", from: "/callout" }],
    },
    {
      as: "tabs",
      title: "Comparison tabs",
      tabs: [
        { label: "Summary", children: [{ as: "text", from: "/summary" }] },
        { label: "Diagram", children: [{ as: "diagram", from: "/diagram" }] },
      ],
    },
    { as: "text", from: "/summary", when: "/hiddenFlag", title: "Should stay hidden" },
  ]

  test("renders all 14 native primitives and dispatches open-file & select-item intents", () => {
    const intents: ComponentIntent[] = []
    const view = rtl.render(
      <Tier1Block
        tree={all14Tree}
        data={fullData}
        theme="light"
        onIntent={(intent) => intents.push(intent)}
      />,
    )

    const root = view.getByTestId("component-tier1")
    for (const primitive of [
      "text",
      "key-rows",
      "bullets",
      "numbered",
      "table",
      "cards",
      "checklist",
      "diff",
      "metrics-strip",
      "diagram",
      "callout",
      "gallery",
      "fold",
      "tabs",
    ]) {
      expect(root.querySelector(`[data-primitive="${primitive}"]`)).not.toBeNull()
    }

    // A diagram is the App's own drawing, not its source.
    expect(root.querySelector('[data-primitive="diagram"] [data-testid="mermaid"]')).not.toBeNull()

    // Conditional node stays hidden
    expect(view.queryByText("Should stay hidden")).toBeNull()

    // Unsafe external gallery image was filtered out; safe data URI remains
    expect(view.queryByText("Blocked remote")).toBeNull()
    expect(view.getByText("Light capture")).toBeTruthy()

    // Click file button -> open-file intent
    const fileButtons = view.getAllByRole("button", { name: "src/cohort.ts" })
    rtl.fireEvent.click(fileButtons[0] as HTMLElement)
    expect(intents).toContainEqual({ intent: "open-file", path: "src/cohort.ts" })

    // Click card -> select-item intent
    rtl.fireEvent.click(view.getByRole("button", { name: /Cohort A/ }))
    expect(intents).toContainEqual({ intent: "select-item", itemId: "c1" })

    // Tabs switch cleanly
    const secondTab = view.getByRole("tab", { name: "Diagram" })
    rtl.fireEvent.click(secondTab)
    expect(secondTab.getAttribute("aria-selected")).toBe("true")
  })

  test("falls back cleanly to fallbackMarkdown when data is null or empty (never blanks)", () => {
    const view = rtl.render(
      <Tier1Block
        tree={[{ as: "text", from: "/missing" }]}
        data={null}
        fallbackMarkdown={"Readable markdown survives missing structured data."}
      />,
    )
    expect(view.getByTestId("component-fallback-markdown").textContent).toContain(
      "Readable markdown survives missing structured data.",
    )
  })

  test("a primitive that does not exist leaves its place empty and never breaks the page", () => {
    const unknown = { as: "hologram", from: "/title", title: "Later" } as unknown as RenderNode
    const tree: RenderNode[] = [unknown, { as: "text", from: "/title" }]
    const view = rtl.render(<Tier1Block tree={tree} data={{ title: "Shown" }} />)
    expect(
      [...view.container.querySelectorAll(".cp-node")].map((node) => node.textContent),
    ).toEqual(["Later", "Shown"])
    expect(renderTier1ToMarkdown([unknown], { title: "Shown" }, "As written")).toBe("As written")
  })

  test("renderTier1ToMarkdown produces readable static Markdown", () => {
    const md = renderTier1ToMarkdown(
      [
        { as: "text", title: "Overview", from: "/summary" },
        { as: "bullets", from: "/bullets" },
      ],
      fullData,
    )
    expect(md).toContain("### Overview")
    expect(md).toContain("- Zero breaking changes")
  })
})
