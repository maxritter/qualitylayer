// The parts of the step pages: fact chips with their tooltips, the
// question facts by kind, the batch strip's waiting marks, the Your call card, the Reader's tools in its one bar, a preview with one header control.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { factKind } = await import("../../src/ui/turn/fact-kind.ts")
const { BatchStrip } = await import("../../src/ui/turn/BatchStrip.tsx")
const { FileInBar } = await import("../../src/ui/docs/FileInBar.tsx")
const { loadTaskBars } = await import("../helpers/task-bars.tsx")
const TaskBars = await loadTaskBars()
const { DocReader } = await import("../../src/ui/reader/DocReader.tsx")
const { PreviewHeader, UpdatedAgo } = await import("../../src/ui/artifact/PreviewControls.tsx")
const { DecisionCard } = await import("../../src/ui/turn/DecisionCard.tsx")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

describe("a choice's facts lead with their kind", () => {
  test("timing, what it adds, and why it holds are read from the line's own words", () => {
    expect(factKind("Usage within five minutes")).toBe("timing")
    expect(factKind("Usage up to an hour late")).toBe("timing")
    expect(factKind("Adds about 1 ms per request")).toBe("adds")
    expect(factKind("Nothing added to the gateway")).toBe("adds")
    expect(factKind("A retry carries the same id, so it counts once")).toBe("why")
    expect(factKind("anything", "Evidence")).toBe("evidence")
    expect(factKind("a flag the Builder does not own", "Needs")).toBe("adds")
  })
})

describe("the batch strip", () => {
  const members = [
    { id: "q1", number: 1, text: "First?" },
    { id: "q2", number: 2, text: "Second?" },
    { id: "q3", number: 3, text: "Third?", answer: "Yes" },
  ] as never
  test("members that wait their turn are marks, the place is read out in words", () => {
    const view = rtl.render(<BatchStrip title="Scope" members={members} currentId="q1" />)
    const items = view.getAllByTestId("batch-strip-item") as HTMLButtonElement[]
    expect(items.map((i) => i.className.includes("waiting"))).toEqual([false, true, false])
    expect(items[1]?.disabled).toBe(true)
    expect(items[1]?.title).toBe("Second?")
    // The strip shows the place; a screen reader hears it in words.
    expect(view.getByTestId("batch-strip-place").className).toBe("sr-only")
    expect(view.getByTestId("batch-strip-place").textContent).toBe("question 1 of 3")
  })
})

describe("a file read in the page's place", () => {
  test("the task's rows name it, lead back, and hold its tools; the document draws no row of its own", async () => {
    const copied = mock()
    const back = mock()
    const view = rtl.render(
      <TaskBars>
        <FileInBar
          detail={{ id: "t", dir: "/work/t" } as never}
          name="01-plan.md"
          file={{ name: "01-plan.md", exists: true } as never}
          back={{ label: "Plan", onClick: back }}
          api={{ openFile: async () => ({}) } as never}
          onCopy={copied}
        />
        <DocReader
          markdown={"## One\n\ntext\n\n## Two\n\ntext\n\n## Three\n\ntext"}
          theme="light"
          loadArtifact={async () => ""}
          inBar
          tools={<button type="button">On this page</button>}
        />
      </TaskBars>,
    )
    expect(view.queryByTestId("doc-tools")).toBeNull()
    const tools = rtl.within(view.getByTestId("page-tools"))
    expect(tools.getByRole("button", { name: "On this page" })).toBeTruthy()
    rtl.fireEvent.click(view.getByRole("button", { name: "Back to Plan" }))
    expect(back).toHaveBeenCalledTimes(1)
    rtl.fireEvent.click(view.getByRole("button", { name: "More" }))
    const menu = rtl.within(await rtl.screen.findByRole("menu"))
    expect(menu.getByRole("menuitem", { name: "Copy as" })).toBeTruthy()
    expect(menu.getByRole("menuitem", { name: "Open file" })).toBeTruthy()
    rtl.fireEvent.click(menu.getByRole("menuitem", { name: "Copy path" }))
    expect(copied).toHaveBeenCalledWith("/work/t/01-plan.md", "Copied the path")
  })
  test("a document with no bar keeps its tools in one row at the top of its page", () => {
    const view = rtl.render(
      <DocReader
        markdown={"## One\n\ntext"}
        theme="light"
        loadArtifact={async () => ""}
        tools={<button type="button">On this page</button>}
      />,
    )
    const row = view.getByTestId("doc-tools")
    expect(rtl.within(row).getByRole("button", { name: "On this page" })).toBeTruthy()
    expect(rtl.within(row).getByRole("button", { name: "Copy document" })).toBeTruthy()
  })
})

describe("a preview's header", () => {
  test("one labelled control, Open in card, and the age as a mark with the full words for a screen reader", () => {
    const open = mock()
    const view = rtl.render(
      <PreviewHeader
        name="Billing mode"
        meta={[<UpdatedAgo key="u" ago="50 min ago" />, "3 comments"]}
        onCard={open}
      />,
    )
    expect(view.queryByRole("button", { name: "Open full size" })).toBeNull()
    const card = view.getByRole("button", { name: "Open in card" })
    expect(card.textContent).toBe("Open in card")
    expect(card.querySelector("svg")).not.toBeNull()
    rtl.fireEvent.click(card)
    expect(open).toHaveBeenCalledTimes(1)
    expect(view.container.textContent).toContain("Updated 50 min ago · 3 comments")
    expect(view.container.querySelector(".preview-ago")?.getAttribute("title")).toBe(
      "Updated 50 min ago",
    )
  })
})

describe("Your call is the question card", () => {
  const item = {
    id: "call-1",
    step: "plan",
    family: "decide",
    kind: "decision",
    kindLabel: "Your call · architecture",
    what: "What happens at the limit",
    why: "Only you can weigh it.",
    state: "open",
    blocking: true,
    answers: { options: ["agree", "change"] },
    call: { options: ["Keep serving", "Block at the limit"], recommended: 0 },
  } as never
  const surface = { task: { id: "t" }, theme: "light" } as never
  test("the question is the title, the recommended choice leads, 1 and 2 answer, one call has no counter", () => {
    const send = mock(async () => true)
    const view = rtl.render(
      <DecisionCard
        item={item}
        index={0}
        total={1}
        surface={surface}
        onAnswer={send}
        onPrevious={() => {}}
        onNext={() => {}}
      />,
    )
    expect(view.getByRole("heading", { level: 2 }).textContent).toBe("What happens at the limit")
    expect(view.getByText("Your call · architecture")).toBeTruthy()
    expect(view.queryByTestId("decision-place")).toBeNull()
    expect(view.queryByRole("button", { name: /Previous|Next/ })).toBeNull()
    const choices = view.getAllByTestId("focus-choice")
    expect(choices[0]?.dataset.recommended).toBe("true")
    expect(choices[0]?.textContent).toContain("Recommended")
    expect(choices[0]?.getAttribute("aria-keyshortcuts")).toBe("1")
    // One field, its words in the placeholder alone.
    expect(view.getAllByPlaceholderText("Or write your own answer…")).toHaveLength(1)
    rtl.fireEvent.keyDown(view.getByTestId("decision-card"), { key: "2" })
    expect(send).toHaveBeenCalledTimes(1)
    expect((send.mock.calls[0] as unknown[])[1]).toMatchObject({ kind: "change", note: "B" })
  })
  test("the card is layout A: Your turn and where it sits, no frame, Agree leads and Change… moves to the field", () => {
    const decision = {
      id: "plan:decision:2",
      step: "plan",
      family: "decide",
      kind: "decision",
      kindLabel: "Engineering decision",
      what: "Use one meter",
      state: "open",
      blocking: true,
      answers: { options: ["agree", "change"] },
    } as never
    const send = mock(async () => true)
    const view = rtl.render(
      <DecisionCard
        item={decision}
        index={0}
        total={3}
        surface={surface}
        onAnswer={send}
        onPrevious={() => {}}
        onNext={() => {}}
        foot={<button type="button">Read document context</button>}
      />,
    )
    const card = view.getByTestId("decision-card")
    expect(card.className).not.toContain("fq-card")
    expect(card.querySelector(".qbc-yt")?.textContent).toBe("Your turn")
    expect(view.getByTestId("decision-place").textContent).toBe(
      "Plan · decision 1 of 3, then Approve the Plan",
    )
    const rows = view.getAllByTestId("decision-choice")
    expect(rows.map((r) => r.textContent)).toEqual(["1RecommendedAgree", "2Change…"])
    expect(rows[0]?.dataset.recommended).toBe("true")
    // The helpers row holds the way into the whole document; no key hint is drawn.
    expect(card.querySelector(".qbc-help")?.textContent).toContain("Read document context")
    expect(card.querySelector("kbd")).toBeNull()
    // A words row moves to the field and sends nothing.
    rtl.fireEvent.click(rows[1] as HTMLElement)
    expect(send).not.toHaveBeenCalled()
    expect(document.activeElement?.tagName).toBe("TEXTAREA")
    rtl.fireEvent.click(rows[0] as HTMLElement)
  })
  test("several decisions keep their counter and arrows", () => {
    const view = rtl.render(
      <DecisionCard
        item={item}
        index={1}
        total={3}
        surface={surface}
        onAnswer={async () => true}
        onPrevious={() => {}}
        onNext={() => {}}
      />,
    )
    expect(view.getByTestId("decision-place").textContent).toContain("decision 2 of 3")
    expect(view.getByRole("button", { name: "Previous decision" })).toBeTruthy()
    expect(view.getByRole("button", { name: "Next decision" })).toBeTruthy()
  })
})
