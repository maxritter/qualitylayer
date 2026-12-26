// The Cockpit's components in a DOM: the reader, the visuals, the gate.

import { afterAll, afterEach, describe, expect, jest, mock, setSystemTime, test } from "bun:test"
import type { TaskDetail } from "../../src/server/api.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

// At module level, not in a hook: Testing Library registers its own hooks when it is
// imported, and it must find a `document` at that moment.
const rtl: Rtl = await mountDom()
const { DocReader, rangeOfQuote, toBlocks } = await import("../../src/ui/reader/DocReader.tsx")
const { MermaidBlock } = await import("../../src/ui/reader/MermaidBlock.tsx")
const { ArtifactFrame } = await import("../../src/ui/reader/ArtifactFrame.tsx")
const { StepActions } = await import("../../src/ui/StepActions.tsx")
const { StatusPill } = await import("../../src/ui/status/StatusPill.tsx")
const { stepLineFor } = await import("../../src/ui/model.ts")
const { Resizer, useStoredWidth } = await import("../../src/ui/Resizer.tsx")

const { tokenWords } = await import("../../src/ui/CostPanel.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const DOC = [
  "---",
  "status: draft",
  "---",
  "",
  "# Research",
  "",
  "The entry point is `src/main.ts`.",
  "",
  "```mermaid",
  "flowchart LR",
  "  a --> b",
  "```",
  "",
  "```artifact",
  "artifacts/flow.html",
  "```",
  "",
].join("\n")

const noArtifact = () => Promise.resolve("<p>flow</p>")
const svg = () => Promise.resolve("<svg data-testid='drawn'></svg>")

describe("the document reader", () => {
  test("drops the frontmatter and splits the rest into commentable blocks", () => {
    const blocks = toBlocks(DOC)
    expect(blocks.map((b) => b.kind)).toEqual(["html", "html", "mermaid", "artifact"])
    expect(blocks[0]?.text).toBe("# Research")
    expect(blocks[3]).toMatchObject({ kind: "artifact", path: "artifacts/flow.html" })
  })

  test("a jump link lands on the decision's heading and marks it", () => {
    const markdown = [
      "## System design",
      "",
      "Intro.",
      "",
      "### Open decision: who can open a shared plan",
      "",
      "| | **A** | **B** |",
      "|---|---|---|",
      "| Who | anyone | seats |",
      "",
      "### The next decision",
      "",
      "Not marked.",
    ].join("\n")
    const view = rtl.render(
      <DocReader
        markdown={markdown}
        theme="qualitylayer"
        loadArtifact={noArtifact}
        at="open-decision-who-can-open-a-shared-plan"
      />,
    )
    const marked = [...view.container.querySelectorAll(".block.jump-target")].map(
      (b) => b.textContent,
    )
    // Only the heading is marked; the reader lands there.
    expect(marked).toHaveLength(1)
    expect(marked[0]).toContain("who can open a shared plan")
  })

  test("labelled lines written one under another (**Size:**, **Risky:**) each keep their own line", () => {
    const blocks = toBlocks(
      [
        "## How we will know it works",
        "",
        "**Oracle:** the count matches `wc -l`.",
        "**Size:** about 2 slices and 4 tasks",
        "**Risky:** none",
        "",
        "A plain paragraph\nwrapped over two lines.",
      ].join("\n"),
    )
    const html = blocks.map((b) => (b.kind === "html" ? b.html : "")).join("")
    expect(html).toMatch(/matches <code>wc -l<\/code>\.<br>\s*<strong>Size:<\/strong>/)
    expect(html).toMatch(/4 tasks<br>\s*<strong>Risky:<\/strong> none/)
    // Ordinary wrapped prose still reads as one paragraph.
    expect(html).toContain("A plain paragraph\nwrapped over two lines.")
  })

  test("a section still to fill reads as being written, never as the template's note to the agent", () => {
    const blocks = toBlocks(
      [
        "## Done means",
        "",
        "<!-- fill: numbered outcomes, each `1. **<outcome>.** <how it shows>`; add `(only you can confirm: …)` -->",
        "",
        '<!-- optional sections: "Reference" -->',
      ].join("\n"),
    )
    const html = blocks.map((b) => (b.kind === "html" ? b.html : "")).join("")
    expect(blocks).toHaveLength(2)
    expect(html).toContain('<p class="fill-pending">Being written</p>')
    expect(html).not.toContain("Still to write")
    expect(html).not.toContain("numbered outcomes")
    expect(html).not.toContain("&lt;!--")
    expect(html).not.toContain("optional sections")
  })

  test("direct reading hides real control comments beside hostile HTML and retains fenced examples", () => {
    const markdown = [
      "## Settled",
      "",
      "````markdown",
      "```html",
      "<!-- ql:decided -->",
      "Literal answer",
      "<!-- /ql:decided -->",
      "```",
      "````",
      "",
      "<!-- ql:decided -->",
      "Actual answer.",
      "<!-- /ql:decided -->",
      '<img src="x" onerror="window.pwned = 1">',
      "",
      "Visible prose <!-- ql:decided --> with an inline comment.",
    ].join("\n")
    const view = rtl.render(
      <DocReader markdown={markdown} theme="qualitylayer" loadArtifact={noArtifact} at="settled" />,
    )
    const literal = view.container.querySelector("code")
    expect(literal?.textContent).toContain("<!-- ql:decided -->")
    expect(literal?.textContent).toContain("<!-- /ql:decided -->")
    expect(view.container.textContent?.match(/ql:decided/g)).toHaveLength(2)
    expect(view.container.textContent).toContain("Actual answer.")
    expect(view.container.textContent).toContain('<img src="x" onerror="window.pwned = 1">')
    expect(view.container.querySelector("img, script, iframe")).toBeNull()
    expect(view.container.querySelector(".jump-target")?.textContent?.trim()).toBe("Settled")
  })

  test("a diff fence marks every added, removed and hunk line, with its text escaped", () => {
    const markdown = [
      "```diff",
      "@@ view.ts",
      " unchanged",
      '+<nav class="filters">',
      "-old line",
      "```",
    ]
    const view = rtl.render(
      <DocReader markdown={markdown.join("\n")} theme="qualitylayer" loadArtifact={noArtifact} />,
    )
    // The rows, not their <pre>: under happy-dom the sanitiser drops <pre> from every code block.
    const kinds = [...view.container.querySelectorAll("span[class^='d-']")].map((s) => s.className)
    expect(kinds).toEqual(["d-hunk", "d-ctx", "d-add", "d-del"])
    expect(view.container.querySelector("nav")).toBeNull()
    expect(view.container.textContent).toContain('+<nav class="filters">')
  })

  test("agent-written markdown cannot bring script, handlers or frames", () => {
    const html = toBlocks(
      [
        "<script>window.pwned = 1</script>",
        "",
        '<img src="x" onerror="window.pwned = 1">',
        "",
        '<iframe src="https://evil.example"></iframe>',
        "",
        "[a link](javascript:alert(1)) and [the docs](https://example.com/docs)",
      ].join("\n"),
    )
      .map((b) => (b.kind === "html" ? b.html : ""))
      .join("")
    // Raw HTML is shown as the text it is; it never becomes an element.
    expect(html).not.toMatch(/<(script|img|iframe)\b/i)
    expect(html).toContain("&lt;script&gt;")
    expect(html).not.toContain("javascript:")
    expect(html).toContain('href="https://example.com/docs"')

    const view = rtl.render(
      <DocReader
        markdown={'<img src="x" onerror="window.pwned = 1">'}
        theme="qualitylayer"
        loadArtifact={noArtifact}
      />,
    )
    expect(view.container.querySelector("img, script, iframe")).toBeNull()
  })
})

describe("later findings in the reader", () => {
  test("an explicit withdrawal stays readable beside the historical agreed point", () => {
    const markdown = [
      "## Done means",
      "",
      "1. **The releases have a measured baseline.** Record time and cost side by side.",
      "",
      "> [!ADDED] build · Max removed the baseline and comparison work.",
      "> Done means point 1 is withdrawn: no measurement and no before/after comparison.",
    ].join("\n")
    const view = rtl.render(
      <DocReader markdown={markdown} theme="qualitylayer" loadArtifact={noArtifact} at="added-1" />,
    )
    expect(view.container.textContent).toContain("The releases have a measured baseline.")
    expect(view.container.textContent).toContain("Done means point 1 is withdrawn")
    expect(view.getByTestId("added-block").textContent).toContain("Added in build")
    expect(view.container.querySelector(".jump-target")?.textContent).toContain(
      "point 1 is withdrawn",
    )
  })

  const read = (markdown: string) =>
    rtl.render(<DocReader markdown={markdown} theme="qualitylayer" loadArtifact={noArtifact} />)

  test("an [!ADDED] block is a callout with its stage pill and reason; other alerts stay quotes", () => {
    const view = read(
      [
        "## Done means",
        "",
        "8. **Upgrade.** One screen.",
        "",
        "> [!ADDED] artifact · from your feedback",
        "> 9. **The Cockpit works one way.** Every gate stops.",
        "",
        "> [!NOTE] heads up",
        "> plain words",
      ].join("\n"),
    )
    const callout = view.getByTestId("added-block")
    expect(callout.textContent).toContain("Added in artifact")
    expect(callout.textContent).toContain("from your feedback")
    expect(callout.textContent).toContain("The Cockpit works one way")
    expect(callout.textContent).not.toContain("[!ADDED]")
    // The other alert is an ordinary quote, marker and all: one callout on the page, not two.
    expect(view.getAllByTestId("added-block")).toHaveLength(1)
    expect(view.container.textContent).toContain("[!NOTE] heads up")
    expect(
      toBlocks("> [!ADDED] artifact · why\n> x\n\n> [!NOTE] y\n> z").map((b) => b.kind),
    ).toEqual(["added", "html"])
  })
})

describe("the Plan pages a person reads", () => {
  const FRAME = [
    "---",
    "type: feature",
    "stage: plan",
    "---",
    "",
    "# Optional steps",
    "",
    "## Problem",
    "",
    "- **The settings are bloated.** Sixteen model pickers.",
    "- **Every step is fixed.** Nothing can be switched off.",
    "",
    "## Done means",
    "",
    "1. **Settings shows one model.** One picker per agent.",
    "2. **Steps can be switched off.** Eight steps, all on.",
    "3. **A security review runs.** Before the final gate.",
    "4. **Docs update runs.** README stays right.",
    "5. **A PM can plan.** With a PRD.",
    "6. **The picture comes when unsure.** Only when the route is unclear.",
    "",
    "> [!ADDED] research · you chose that the question comes every time",
    "> 6. **The picture comes at every start.** Even when the route is obvious.",
    "",
    "7. **The site shows the flow.** Lifecycle updated.",
    "",
    "> [!ADDED] artifact · you asked for a Copy menu",
    "> 8. **Any document can be copied out.** Formatted or Markdown.",
    "",
    "9. **A mod draws the band.** Inside the terminal.",
    "10. **A role sets the route.** Developer or product manager.",
    "11. **An artifact proves its ground.** Spikes before the gate.",
    "",
    "## Not doing",
    "",
    "- No per-step model.",
    "- No guided tour.",
    "",
    "## Decided with you",
    "",
    "| Question | Your answer |",
    "|---|---|",
    "| What ships first? | Everything at once |",
    "| How is the PM track chosen? | Per task |",
    "| Which steps are optional? | Simplify, checkpoints |",
    "",
  ].join("\n")

  const read = (markdown: string) =>
    rtl.render(
      <DocReader
        markdown={markdown}
        theme="qualitylayer"
        loadArtifact={noArtifact}
        renderMermaid={svg}
      />,
    )

  test("a list led by bold headlines is one folded row per item, opened on click", () => {
    const view = read(FRAME)
    const rows = view.getAllByTestId("folded-row")
    // 2 problems and 11 outcomes: the callout that restates item 6 is not a 12th.
    expect(rows).toHaveLength(13)
    expect(view.container.textContent).toContain("Settings shows one model")
    // The detail is not on the page until the row is opened.
    expect(view.container.textContent).not.toContain("One picker per agent")
    rtl.fireEvent.click(view.getByRole("button", { name: /Settings shows one model/ }))
    expect(view.container.textContent).toContain("One picker per agent")
  })

  test("a callout that restates an item replaces it in place; a new number is added", () => {
    const view = read(FRAME)
    const six = view.getAllByTestId("folded-row")[7] as HTMLElement
    expect(six.textContent).toContain("The picture comes at every start")
    expect(six.textContent).toContain("updated · research")
    // One copy of the item, and no callout under the list.
    expect(view.container.textContent).not.toContain("The picture comes when unsure")
    expect(view.queryAllByTestId("added-block")).toHaveLength(0)
    const eight = view.getAllByTestId("folded-row")[9] as HTMLElement
    expect(eight.textContent).toContain("Any document can be copied out")
    expect(eight.textContent).toContain("added · artifact")
    // The earlier wording and the reason are behind the click.
    expect(view.queryByTestId("earlier-wording")).toBeNull()
    rtl.fireEvent.click(six.querySelector("button") as HTMLElement)
    expect(view.getByTestId("earlier-wording").textContent).toContain(
      "The picture comes when unsure",
    )
    expect(six.textContent).toContain("you chose that the question comes every time")
  })

  test("a question/answer table is one compact row per question, behind its labelled count", () => {
    const view = read(FRAME)
    expect(view.queryAllByTestId("qa-row")).toHaveLength(0)
    expect(view.container.textContent).not.toContain("Everything at once")
    const fold = view.getByRole("button", { name: /Decided with you/ })
    expect(fold.textContent).toContain("3")
    rtl.fireEvent.click(fold)
    const rows = view.getAllByTestId("qa-row")
    expect(rows).toHaveLength(3)
    expect(rows[0]?.textContent).toBe("What ships first?Everything at once")
  })

  test("Not doing folds behind its count; Done means and the problem stay on the page", () => {
    const view = read(FRAME)
    const fold = view.getByRole("button", { name: /Not doing/ })
    expect(fold.textContent).toContain("2")
    expect(view.container.textContent).not.toContain("No guided tour")
    rtl.fireEvent.click(fold)
    expect(view.container.textContent).toContain("No guided tour")
    rtl.fireEvent.click(fold)
    expect(view.container.textContent).not.toContain("No guided tour")
  })

  test("the agent's documents render complete: no rows, no folds", () => {
    const details = FRAME.replace("type: feature\nstage: plan", "type: plan-agents")
    const view = read(details)
    expect(view.queryAllByTestId("folded-row")).toHaveLength(0)
    expect(view.queryByTestId("folds")).toBeNull()
    expect(view.container.textContent).toContain("One picker per agent")
    expect(view.container.textContent).toContain("No guided tour")
    expect(view.getAllByTestId("added-block")).toHaveLength(2)
  })

  test("a jump link to a callout opens the row it was folded into", () => {
    const view = rtl.render(
      <DocReader markdown={FRAME} theme="qualitylayer" loadArtifact={noArtifact} at="added-1" />,
    )
    const row = view.getAllByTestId("folded-row")[7] as HTMLElement
    expect(row.className).toContain("jump-target")
    expect(row.textContent).toContain("Even when the route is obvious")
  })

  test("the system design's diagrams fold behind a count", () => {
    const artifact = [
      "---",
      "type: artifact",
      "---",
      "",
      "# Artifact",
      "",
      "## System design",
      "",
      "Intro.",
      "",
      "```mermaid",
      "flowchart LR",
      "  a --> b",
      "```",
      "",
      "### The start",
      "",
      "```mermaid",
      "flowchart LR",
      "  c --> d",
      "```",
      "",
    ].join("\n")
    const page = read(artifact)
    expect(page.queryAllByTestId("block").some((b) => b.textContent?.includes("The start"))).toBe(
      false,
    )
    const fold = page.getByRole("button", { name: /How it fits together/ })
    expect(fold.textContent).toContain("2 diagrams")
    rtl.fireEvent.click(fold)
    expect(page.getAllByTestId("block").some((b) => b.textContent?.includes("The start"))).toBe(
      true,
    )
  })
})

describe("a mermaid block", () => {
  test("shows the drawing", async () => {
    const view = rtl.render(<MermaidBlock source="flowchart LR\n a --> b" theme="x" render={svg} />)
    expect(await view.findByTestId("drawn")).toBeDefined()
    expect(view.queryByText("parsed ✓")).toBeNull()
  })

  test("zooms inline in steps of ×1.25 within 0.25 to 4, fits again, answers its keys, and keeps its zoom", async () => {
    const block = <MermaidBlock source="flowchart LR\n a --> b" theme="x" render={svg} />
    const view = rtl.render(block)
    await view.findByTestId("drawn")
    const zoom = () => (view.getByTestId("drawn") as unknown as SVGElement).style.zoom
    const press = (label: string, times = 1) => {
      for (let i = 0; i < times; i++) rtl.fireEvent.click(view.getByRole("button", { name: label }))
    }
    expect(zoom()).toBe("1")
    press("Zoom in")
    expect(zoom()).toBe("1.25")
    press("Zoom in")
    expect(zoom()).toBe("1.5625")
    press("Fit")
    expect(zoom()).toBe("1")

    // Keys work while the block has focus: + zooms in, − (and the hyphen) out, 0 fits.
    const focus = view.getByTestId("mermaid")
    rtl.fireEvent.keyDown(focus, { key: "+" })
    expect(zoom()).toBe("1.25")
    rtl.fireEvent.keyDown(focus, { key: "−" })
    rtl.fireEvent.keyDown(focus, { key: "-" })
    expect(zoom()).toBe("0.8")
    rtl.fireEvent.keyDown(focus, { key: "0" })
    expect(zoom()).toBe("1")

    // The ends of the range hold.
    press("Zoom in", 9)
    expect(zoom()).toBe("4")
    press("Zoom out", 14)
    expect(zoom()).toBe("0.25")

    // A re-render, with the same drawing, keeps what the reader chose.
    view.rerender(block)
    expect(zoom()).toBe("0.25")
  })

  test("keeps no size observer after it goes, inline or fullscreen, however often it zooms", async () => {
    const real = globalThis.ResizeObserver
    let active = 0
    globalThis.ResizeObserver = class {
      observe() {
        active++
      }
      unobserve() {}
      disconnect() {
        active--
      }
    } as unknown as typeof ResizeObserver
    try {
      const view = rtl.render(
        <MermaidBlock source="flowchart LR\n a --> b" theme="x" render={svg} />,
      )
      await view.findByTestId("drawn")
      rtl.fireEvent.click(view.getByRole("button", { name: "Open the diagram fullscreen" }))
      const full = await view.findByTestId("diagram-fullscreen")
      for (let i = 0; i < 5; i++) {
        rtl.fireEvent.click(rtl.within(full).getByRole("button", { name: "Zoom in" }))
      }
      expect(active).toBeLessThanOrEqual(2)
      view.unmount()
      expect(active).toBe(0)
    } finally {
      globalThis.ResizeObserver = real
    }
  })

  test("a diagram that does not parse leaves nothing of Mermaid's in the page", async () => {
    const view = rtl.render(<MermaidBlock source={"flowchart LR\n a -->"} theme="x" />)
    expect(await view.findByText("does not parse", {}, { timeout: 10_000 })).toBeDefined()
    const outside = [...document.body.children].filter((el) => el !== view.container)
    expect(outside.map((el) => `${el.tagName}#${el.id}`)).toEqual([])
  })

  test("shows the parser's message and the source when it does not parse", async () => {
    const broken = () => Promise.reject(new Error("Parse error on line 2"))
    const view = rtl.render(<MermaidBlock source="flowchart LR\n a --" theme="x" render={broken} />)
    expect(await view.findByText("does not parse")).toBeDefined()
    expect(view.getByText(/Parse error on line 2/)).toBeDefined()
    expect(view.container.textContent).toContain("a --")
  })
})

describe("an artifact", () => {
  test("is mounted as srcdoc in a script-only sandbox, policy first, never by URL", async () => {
    const load = mock((_name: string) =>
      Promise.resolve("<html><head><title>t</title></head><body>hi</body></html>"),
    )
    const view = rtl.render(<ArtifactFrame path="artifacts/flow.html" load={load} />)
    const frame = (await view.findByTitle("artifacts/flow.html")) as HTMLIFrameElement
    expect(load).toHaveBeenCalledWith("flow.html")
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts")
    expect(frame.getAttribute("src")).toBeNull()
    const srcdoc = frame.getAttribute("srcdoc") ?? ""
    expect(srcdoc.indexOf("Content-Security-Policy")).toBeGreaterThan(-1)
    expect(srcdoc.indexOf("Content-Security-Policy")).toBeLessThan(srcdoc.indexOf("<title>"))
  })

  test("fullscreen reuses a sandboxed frame; its close button closes it", async () => {
    const view = rtl.render(<ArtifactFrame path="artifacts/flow.html" load={noArtifact} />)
    await view.findByTitle("artifacts/flow.html")
    rtl.fireEvent.click(view.getByRole("button", { name: "Open fullscreen" }))
    const full = view.getByTitle("artifacts/flow.html (fullscreen)")
    expect(full.getAttribute("sandbox")).toBe("allow-scripts")
    // Escape belongs to the Dialog's own listener and is checked in a real browser; happy-dom does not
    // deliver it to the dialog's document listener.
    rtl.fireEvent.click(view.getByRole("button", { name: "Close fullscreen" }))
    await rtl.waitFor(() =>
      expect(view.queryByTitle("artifacts/flow.html (fullscreen)") === null).toBe(true),
    )
  })

  test("a height message from anywhere but the frame's own window is ignored", async () => {
    const view = rtl.render(<ArtifactFrame path="artifacts/flow.html" load={noArtifact} />)
    const frame = (await view.findByTitle("artifacts/flow.html")) as HTMLIFrameElement
    const child = await rtl.waitFor(() => {
      const source = frame.contentWindow
      expect(source).not.toBeNull()
      return source
    })
    rtl.act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          data: { type: "qualitylayer:height", height: 900 },
          source: child,
        }),
      )
    })
    await rtl.waitFor(() => expect(frame.style.height).toBe("900px"))
    // The first update proves the listener is active before testing the foreign sender.
    await rtl.act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          data: { type: "qualitylayer:height", height: 1250 },
          source: window,
        }),
      )
    })
    expect(frame.style.height).toBe("900px")
  })

  test("a missing artifact says so", async () => {
    const load = () => Promise.reject(new Error("artifacts/flow.html does not exist"))
    const view = rtl.render(<ArtifactFrame path="artifacts/flow.html" load={load} />)
    expect(await view.findByText("artifacts/flow.html does not exist")).toBeDefined()
  })
})

describe("the step's actions and the live status", () => {
  const NOW = Date.now()
  const session = {
    agent: "claude-code",
    phase: "plan",
    state: "waiting" as const,
    heartbeat: NOW,
    since: NOW,
    checkout: "/repo",
  }
  const bar = (
    task: TaskDetail,
    view: string,
    drafts: number,
    handlers: Partial<Parameters<typeof StepActions>[0]> = {},
  ) =>
    rtl.render(
      <StepActions
        step={stepLineFor(task, view, drafts, NOW)}
        busy={false}
        onApprove={() => {}}
        onChanges={() => {}}
        onOpen={() => {}}
        onCopy={() => {}}
        {...handlers}
      />,
    )
  const pill = (task: TaskDetail) =>
    rtl.render(<StatusPill task={task} onGo={() => {}} onCopy={() => {}} onOpen={() => {}} />)

  test("without an open gate the Plan has no Approve and no Request changes, and neither has a document of another stage", () => {
    const writing = detail({ stage: "plan", session: { ...session, state: "busy" } })
    const view = bar(writing, "01-plan.md", 0)
    expect(view.queryByRole("button", { name: "Approve" })).toBeNull()
    expect(view.queryByRole("button", { name: "Request changes…" })).toBeNull()
    // Nothing to do: no row at all, the pill says the agent works.
    expect(view.queryByTestId("step-actions")).toBeNull()
    rtl.cleanup()
    const other = bar(writing, "02-implement.md", 0)
    expect(other.queryByText("Approve")).toBeNull()
  })

  test("a working agent is a turning blue ring in the pill; never initials or a pinging dot", () => {
    const view = pill(detail({ session: { ...session, state: "busy" } }))
    const status = view.getByTestId("status-pill")
    expect(status.dataset.state).toBe("working")
    expect(status.querySelector(".q-st-spin")).not.toBeNull()
    expect(view.container.querySelector(".live-dot")).toBeNull()
    expect(view.container.textContent).not.toContain("CC")
  })

  test("a stale waiting flag without an open question does not claim a user answer is needed", () => {
    const view = pill(detail({ session: { ...session, state: "waiting" }, question: null }))
    const status = view.getByTestId("status-pill")
    expect(status.dataset.state).toBe("working")
    expect(status.textContent).not.toContain("waits for your answer")
  })

  test("research helpers at work are counted on the pill and listed in its panel", async () => {
    const view = pill(
      detail({
        session: { ...session, state: "busy" },
        helpers: [
          { id: "r1-a", line: "Tracing v11 sharing", at: NOW, started: NOW - 60_000 },
          { id: "r2-a", line: null, at: null },
        ],
      }),
    )
    const status = view.getByTestId("status-pill")
    expect(status.textContent).toContain("Claude Code · reading the code")
    expect(status.textContent).toContain("1 agent")
    rtl.fireEvent.click(status)
    const panel = await view.findByTestId("status-panel")
    expect(panel.textContent).toContain("Agents it started · 2 running")
    expect(panel.textContent).toContain("Tracing v11 sharing")
  })

  /** The Plan's gate while the other agent's review is still out: Approve waits for it. */
  const reviewing = (row: Record<string, unknown>) =>
    detail({
      stage: "plan",
      action: "review",
      gate: { ...pendingGate("01-plan.md"), locked: "Approve unlocks when the review is in" },
      session,
      helpers: [
        {
          id: "review-plan",
          kind: "review",
          label: "Codex review",
          state: "running",
          line: "reading 01-plan.md",
          at: NOW,
          findings: null,
          ...row,
        } as never,
      ],
    })

  test("a review the decision waits for has no estimate on its first run; with history it says about how long is left", () => {
    const first = bar(reviewing({ started: NOW - 130_000, typical: null }), "01-plan.md", 0)
    expect(first.queryByTestId("helper-left")).toBeNull()
    expect(first.container.textContent).not.toContain("estimate")
    first.unmount()
    const known = bar(reviewing({ started: NOW - 130_000, typical: 300_000 }), "01-plan.md", 0)
    expect(known.getByTestId("helper-left").textContent).toBe("about 3 min left")
    expect((known.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(
      true,
    )
  })

  test("the review's elapsed time moves on its own between the App's events", () => {
    jest.useFakeTimers()
    setSystemTime(new Date(NOW))
    try {
      const view = bar(reviewing({ started: NOW - 65_000, typical: null }), "01-plan.md", 0)
      expect(view.getByTestId("helper-run").textContent).toContain("running 1:05")
      rtl.act(() => {
        jest.advanceTimersByTime(5_000)
      })
      expect(view.getByTestId("helper-run").textContent).toContain("running 1:10")
    } finally {
      jest.useRealTimers()
      setSystemTime()
    }
  })

  test("approve calls the decision once", () => {
    const onApprove = mock(() => {})
    const view = bar(
      detail({ action: "review", gate: pendingGate("01-plan.md"), session }),
      "01-plan.md",
      0,
      { onApprove },
    )
    rtl.fireEvent.click(view.getByText("Approve"))
    expect(onApprove).toHaveBeenCalledTimes(1)
  })

  test("without a draft, Request changes opens the comments; with one it sends them", () => {
    const onComment = mock(() => {})
    const empty = bar(
      detail({ action: "review", gate: pendingGate("01-plan.md"), session }),
      "01-plan.md",
      0,
      { onComment },
    )
    const ask = empty.getByText("Request changes…") as HTMLButtonElement
    expect(ask.disabled).toBe(false)
    rtl.fireEvent.click(ask)
    expect(onComment).toHaveBeenCalledTimes(1)
    rtl.cleanup()
    const onChanges = mock(() => {})
    const withDraft = bar(
      detail({ action: "review", gate: pendingGate("01-plan.md"), session }),
      "01-plan.md",
      1,
      { onChanges },
    )
    const send = withDraft.getByText("Request changes…") as HTMLButtonElement
    expect(send.disabled).toBe(false)
    rtl.fireEvent.click(send)
    expect(onChanges).toHaveBeenCalledTimes(1)
  })

  test("a step the task is past has no actions of its own; the final gate has its Approve", () => {
    const atReview = detail({
      stage: "verify",
      verifyMode: "yours",
      action: "final",
      gate: pendingGate("final"),
      session,
    })
    const other = bar(atReview, "01-plan.md", 0)
    expect(other.queryByTestId("step-actions")).toBeNull()
    rtl.cleanup()
    const final = bar(atReview, "verify", 0)
    expect(final.queryByText("Waits for your review")).toBeNull()
    expect(final.getByRole("button", { name: "Approve" })).toBeDefined()
  })
})

describe("teammates' verdicts on the owner's gate", () => {
  const NOW = 100 * 60_000
  const said = (
    id: string,
    author: string,
    verdict: "approve" | "changes" | undefined,
    remark: string,
    over: Record<string, unknown> = {},
  ) => ({
    id,
    doc: "01-plan.md",
    quote: "",
    remark,
    created: NOW - 3 * 60_000,
    author,
    source: "team" as const,
    ...(verdict !== undefined ? { verdict } : {}),
    ...over,
  })
  const gated = (comments: TaskDetail["comments"]) =>
    detail({
      stage: "plan",
      action: "review",
      gate: { ...pendingGate("01-plan.md"), id: "g1", targets: ["01-plan.md"] },
      session: {
        agent: "claude-code",
        phase: "plan",
        state: "waiting" as const,
        heartbeat: NOW,
        since: NOW,
        checkout: "/repo",
      },
      comments,
    })
  const bar = (task: TaskDetail) =>
    rtl.render(
      <StepActions
        step={stepLineFor(task, "01-plan.md", 0, NOW)}
        busy={false}
        onApprove={() => {}}
        onChanges={() => {}}
        onOpen={() => {}}
        onCopy={() => {}}
      />,
    )

  test("each teammate's latest verdict is a line above the unchanged decision buttons", () => {
    const view = bar(
      gated([
        said("t1", "anna@acme.test", "approve", "", { created: NOW - 10 * 60_000 }),
        said("t2", "ben@acme.test", "changes", "Name the keys"),
        said("t3", "ben@acme.test", undefined, "And the TTLs"),
      ]),
    )
    const lines = view.getAllByTestId("advice-line").map((li) => li.textContent)
    expect(lines).toEqual([
      expect.stringContaining("anna approved"),
      expect.stringContaining("ben asked for changes · 2 comments"),
    ])
    expect(lines[0]).toContain("10 min ago")
    expect(view.getByRole("button", { name: "Approve" })).toBeDefined()
  })

  test("a teammate's later verdict replaces an earlier one, and a taken comment still counts", () => {
    const view = bar(
      gated([
        said("t1", "ben@acme.test", "changes", "Name the keys", { created: 1, delivered: true }),
        said("t2", "ben@acme.test", "approve", "", { created: 2 }),
      ]),
    )
    expect(view.getAllByTestId("advice-line").map((li) => li.textContent)).toEqual([
      expect.stringContaining("ben approved"),
    ])
  })

  test("without a teammate's verdict there is no advice", () => {
    const view = bar(gated([said("t1", "ben@acme.test", undefined, "Just a question")]))
    expect(view.queryAllByTestId("advice-line")).toEqual([])
  })
})

describe("a panel resizer", () => {
  test("keys resize within the bounds and a double-click resets", () => {
    const sizes: number[] = []
    const reset = mock(() => {})
    const view = rtl.render(
      <Resizer
        side="left"
        label="Resize the review panel"
        width={340}
        min={280}
        max={600}
        onResize={(w) => sizes.push(w)}
        onReset={reset}
      />,
    )
    const handle = view.getByRole("separator", { name: "Resize the review panel" })
    rtl.fireEvent.keyDown(handle, { key: "ArrowLeft" })
    rtl.fireEvent.keyDown(handle, { key: "ArrowRight", shiftKey: true })
    rtl.fireEvent.doubleClick(handle)
    expect(sizes).toEqual([356, 292])
    expect(reset).toHaveBeenCalledTimes(1)
  })

  test("a stored width is clamped to the bounds", () => {
    localStorage.setItem("test-width", "9999")
    let seen = 0
    function Probe() {
      seen = useStoredWidth("test-width", 264, 200, 440).width
      return null
    }
    rtl.render(<Probe />)
    expect(seen).toBe(440)
    localStorage.removeItem("test-width")
  })
})

describe("the cost panel", () => {
  test("tokens read as people say them", () => {
    expect(tokenWords(812)).toBe("812")
    expect(tokenWords(340_000)).toBe("340K")
    expect(tokenWords(2_400_000)).toBe("2.4M")
  })
})

describe("the words a quote marks", () => {
  test("raw Markdown heading and emphasis quotes match their rendered words", () => {
    const host = document.createElement("div")
    host.innerHTML = "<h2>Summary</h2><p><strong>Tenant isolation</strong> stays intact.</p>"
    document.body.append(host)
    expect(rangeOfQuote(host, "## Summary")?.toString()).toBe("Summary")
    expect(rangeOfQuote(host, "**Tenant isolation** stays intact.")?.toString()).toBe(
      "Tenant isolation stays intact.",
    )
    expect(rangeOfQuote(host, "## A changed heading")).toBeNull()
    host.remove()
  })
  test("the range covers the quoted words only, across inline markup and line breaks", () => {
    const host = document.createElement("div")
    host.innerHTML =
      "<p>Retries: switched job types use its <b>default of five</b>\nattempts. Others stay.</p>"
    document.body.append(host)
    const range = rangeOfQuote(host, "switched job types use its default of five attempts")
    expect(range?.toString().replace(/\s+/g, " ")).toBe(
      "switched job types use its default of five attempts",
    )
    expect(rangeOfQuote(host, "words that are not there")).toBeNull()
    host.remove()
  })
})
