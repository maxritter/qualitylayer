// The shared choice list (turn/ChoiceList.tsx), layout "A, compact list": one column of rows. Grade 1
// and choices without details are the answer itself; grade 2 and 3 rows are disclosures (the
// recommended one open), with the facts, the diagram thumbnail under them and Choose this. A choice's
// evidence is the agents' record: the card never shows it.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { QuestionChoice } from "../../src/core/task/question.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ChoiceList, leftToRight } = await import("../../src/ui/turn/ChoiceList.tsx")
const { loadMermaidFrom } = await import("../../src/ui/reader/MermaidBlock.tsx")
loadMermaidFrom(
  async () =>
    ({
      default: {
        initialize: () => {},
        render: async () => ({
          svg: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120"><g class="node default"><rect width="80" height="30"/><text>Settings</text></g></svg>',
        }),
      },
    }) as never,
)
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const plain: QuestionChoice[] = [{ label: "Keep them on seats" }, { label: "Move at renewal" }]
const detailed: QuestionChoice[] = [
  {
    label: "Two rows",
    facts: ["Adds a second saved value", "Tests run on: main's runtime", "Within five minutes"],
    diagram: "flowchart TB\n  A[Settings] --> B[Questions]\n  A --> C[Approvals]",
    evidence: [{ label: "One shared value today" }, { label: "Plan", href: "03-plan.md#rollout" }],
  },
  { label: "One row", facts: ["The easiest to read"] },
  { label: "Change…", words: true },
]

const base = {
  theme: "light",
  idPrefix: "t",
  onChoose: () => {},
}

test("grade 1: each row is the answer itself, with its key and the recommended mark above the label", () => {
  const onChoose = mock((_index: number) => {})
  const view = rtl.render(
    <ChoiceList {...base} choices={plain} recommended={[0]} grade={1} onChoose={onChoose} />,
  )
  const rows = view.getAllByTestId("choice")
  expect(rows).toHaveLength(2)
  expect(rows[0]?.tagName).toBe("BUTTON")
  expect(rows[0]?.textContent).toBe("1RecommendedKeep them on seats")
  expect(rows[1]?.textContent).toBe("2Move at renewal")
  expect(rows[0]?.getAttribute("aria-keyshortcuts")).toBe("1")
  // The mark sits above the label, not beside it.
  expect(rows[0]?.querySelector(".cl-rec")?.nextElementSibling?.className).toContain("cl-label")
  rtl.fireEvent.click(rows[1] as HTMLElement)
  expect(onChoose).toHaveBeenCalledWith(1)
})

test("grade 2 choices without details are plain answer rows beside the disclosure rows", () => {
  const onChoose = mock((_index: number) => {})
  const view = rtl.render(
    <ChoiceList
      {...base}
      choices={[{ label: "A", facts: ["Cheap"] }, { label: "B" }]}
      recommended={[0]}
      grade={2}
      onChoose={onChoose}
    />,
  )
  const [first, second] = view.getAllByTestId("choice") as HTMLElement[]
  expect(first?.querySelector("button[aria-expanded]")).not.toBeNull()
  expect(second?.tagName).toBe("BUTTON")
  rtl.fireEvent.click(second as HTMLElement)
  expect(onChoose).toHaveBeenCalledWith(1)
})

test("grade 2 and 3: rows are disclosures, the recommended one open, several may be open", () => {
  const view = rtl.render(<ChoiceList {...base} choices={detailed} recommended={[0]} grade={3} />)
  const heads = view
    .getAllByRole("button", { expanded: true })
    .concat(view.getAllByRole("button", { expanded: false }))
  expect(heads).toHaveLength(2)
  const [one, two] = view.getAllByTestId("choice-head") as HTMLElement[]
  expect(one?.getAttribute("aria-expanded")).toBe("true")
  expect(two?.getAttribute("aria-expanded")).toBe("false")
  expect(one?.getAttribute("aria-controls")).toBeTruthy()
  expect(document.getElementById(one?.getAttribute("aria-controls") ?? "")).not.toBeNull()
  // Closed, the first fact stands in as a clamped gist; open, the facts replace it.
  expect(two?.querySelector(".cl-gist")?.textContent).toBe("The easiest to read")
  expect(one?.querySelector(".cl-gist")).toBeNull()
  rtl.fireEvent.click(two as HTMLElement)
  expect(two?.getAttribute("aria-expanded")).toBe("true")
  expect(one?.getAttribute("aria-expanded")).toBe("true")
  rtl.fireEvent.click(one as HTMLElement)
  expect(one?.getAttribute("aria-expanded")).toBe("false")
  expect(document.getElementById(one?.getAttribute("aria-controls") ?? "")).toBeNull()
})

test("an open row shows kind-marked facts, the diagram under them with one Enlarge, and Choose this; never the evidence", async () => {
  const onChoose = mock((_index: number) => {})
  const view = rtl.render(
    <ChoiceList {...base} choices={detailed} recommended={[0]} grade={3} onChoose={onChoose} />,
  )
  const body = view.getByTestId("choice-facts").closest(".cl-body") as HTMLElement
  const marks = [...view.getByTestId("choice-facts").querySelectorAll(".cl-fk")].map((mark) =>
    mark.getAttribute("data-kind"),
  )
  expect(marks).toEqual(["adds", "why", "timing"])
  expect(body.textContent).toContain("Tests run on")
  expect(body.querySelector("[data-testid=mermaid]")).not.toBeNull()
  const enlarge = await rtl.within(body).findAllByRole("button", { name: "Enlarge the diagram" })
  expect(enlarge).toHaveLength(1)
  // The button is a sibling of the drawing, never inside it, and the kind stands in the corner.
  expect(enlarge[0]?.closest("[role=img]")).toBeNull()
  expect(body.querySelector(".visual-corner")?.textContent).toBe("Architecture")
  // The inline zoom toolbar is not part of a thumbnail: the bar is hidden by the stylesheet, and
  // Enlarge is the one action drawn next to the picture.
  // The diagram follows the facts in one column: nothing stands beside the facts.
  const facts = view.getByTestId("choice-facts")
  expect(facts.nextElementSibling?.className).toContain("cl-dg")
  // The evidence stays with the agents.
  expect(body.textContent).not.toContain("One shared value today")
  expect(body.textContent).not.toContain("evidence")
  const choose = rtl.within(body).getByRole("button", { name: "Choose this" })
  expect(choose.className).toContain("primary")
  rtl.fireEvent.click(choose)
  expect(onChoose).toHaveBeenCalledWith(0)
})

test("a thumbnail takes no focus of its own: the diagram contributes only Enlarge to the tab order", async () => {
  const view = rtl.render(<ChoiceList {...base} choices={detailed} recommended={[0]} grade={3} />)
  const body = view.getByTestId("choice-facts").closest(".cl-body") as HTMLElement
  const frame = await rtl.waitFor(() => {
    const found = body.querySelector<HTMLElement>(".cl-dg .mermaid-body")
    if (found === null) throw new Error("not drawn yet")
    return found
  })
  const thumbnail = body.querySelector(".cl-dg") as HTMLElement
  // Neither the group nor the scrolling region is a tab stop (their SVG text is no stop either).
  expect(thumbnail.querySelector(".visual")?.hasAttribute("tabindex")).toBe(false)
  expect(frame.hasAttribute("tabindex")).toBe(false)
  const stops = thumbnail.querySelectorAll("a[href], button, input, select, textarea, [tabindex]")
  expect([...stops].map((stop) => stop.getAttribute("aria-label"))).toEqual(["Enlarge the diagram"])
})

test("a flowchart written top to bottom is drawn left to right under the facts", () => {
  expect(leftToRight("flowchart TB\n  A --> B")).toBe("flowchart LR\n  A --> B")
  expect(leftToRight("graph TD\n  A --> B")).toBe("graph LR\n  A --> B")
  expect(leftToRight("flowchart LR\n  A --> B")).toBe("flowchart LR\n  A --> B")
  expect(leftToRight("sequenceDiagram\n  A->>B: hi")).toBe("sequenceDiagram\n  A->>B: hi")
})

test("Choose this is primary only on the recommended row", () => {
  const view = rtl.render(<ChoiceList {...base} choices={detailed} recommended={[1]} grade={2} />)
  const [one, two] = view.getAllByTestId("choice-head") as HTMLElement[]
  expect(two?.getAttribute("aria-expanded")).toBe("true")
  rtl.fireEvent.click(one as HTMLElement)
  const buttons = view.getAllByRole("button", { name: "Choose this" })
  expect(buttons).toHaveLength(2)
  expect(buttons[0]?.className).not.toContain("primary")
  expect(buttons[1]?.className).toContain("primary")
})

test("a choice that asks for words reads with its ellipsis and is chosen like any row", () => {
  const onChoose = mock((_index: number) => {})
  const view = rtl.render(
    <ChoiceList
      {...base}
      choices={[{ label: "Agree" }, { label: "Change", words: true }]}
      recommended={[0]}
      grade={1}
      onChoose={onChoose}
    />,
  )
  const rows = view.getAllByTestId("choice")
  expect(rows[1]?.textContent).toBe("2Change…")
  rtl.fireEvent.click(rows[1] as HTMLElement)
  expect(onChoose).toHaveBeenCalledWith(1)
})

test("a grade 3 choice without evidence shows only its facts, with no evidence line", () => {
  const view = rtl.render(
    <ChoiceList
      {...base}
      choices={[{ label: "A", facts: ["Cheap"] }]}
      recommended={[0]}
      grade={3}
    />,
  )
  expect(view.getByTestId("choice-facts").textContent).toBe("Cheap")
  expect(view.queryByText(/evidence/i)).toBeNull()
})

test("multi-select keeps real checkboxes; details fold on their own button", () => {
  const toggle = mock((_index: number) => {})
  const view = rtl.render(
    <ChoiceList
      {...base}
      choices={detailed}
      recommended={[0, 1]}
      grade={2}
      multi={{ on: [1], toggle }}
    />,
  )
  const boxes = view.getAllByRole("checkbox") as HTMLInputElement[]
  expect(boxes).toHaveLength(2)
  expect(boxes[0]?.checked).toBe(false)
  expect(boxes[1]?.checked).toBe(true)
  expect(view.container.querySelector("fieldset")?.getAttribute("aria-label")).toBe(
    "Choices, pick one or more",
  )
  rtl.fireEvent.click(boxes[0] as HTMLElement)
  expect(toggle).toHaveBeenCalledWith(0)
  // The details button belongs to the row, not to the checkbox.
  const more = view.getAllByRole("button", { name: /Details of choice 1/ })[0] as HTMLElement
  expect(more.getAttribute("aria-expanded")).toBe("true")
  expect(view.queryByRole("button", { name: "Choose this" })).toBeNull()
})

test("read only: every choice opens to its details, and nothing can be chosen", () => {
  const view = rtl.render(
    <ChoiceList {...base} choices={detailed} recommended={[0]} grade={3} readOnly />,
  )
  expect(view.getAllByTestId("choice")).toHaveLength(3)
  expect(view.queryByRole("button", { name: "Choose this" })).toBeNull()
  expect(view.queryAllByRole("checkbox")).toHaveLength(0)
  const heads = view.getAllByTestId("choice-head")
  expect(heads[0]?.getAttribute("aria-expanded")).toBe("true")
  rtl.fireEvent.click(heads[0] as HTMLElement)
  expect(heads[0]?.getAttribute("aria-expanded")).toBe("false")
  view.rerender(<ChoiceList {...base} choices={plain} recommended={[0]} grade={1} readOnly />)
  expect(view.queryAllByRole("button")).toHaveLength(0)
})

test("disabled rows cannot be chosen", () => {
  const onChoose = mock((_index: number) => {})
  const view = rtl.render(
    <ChoiceList
      {...base}
      choices={plain}
      recommended={[0]}
      grade={1}
      disabled
      onChoose={onChoose}
    />,
  )
  for (const row of view.getAllByTestId("choice"))
    expect((row as HTMLButtonElement).disabled).toBe(true)
})

test("what the person opens or closes is theirs; a republished card opens its recommended row", () => {
  const view = rtl.render(
    <ChoiceList {...base} choices={[{ label: "A" }, { label: "B" }]} recommended={[0]} grade={1} />,
  )
  expect(view.queryAllByRole("button", { expanded: false })).toHaveLength(0)
  // The same question, republished at grade 2 with facts: the recommended row opens by itself.
  view.rerender(
    <ChoiceList
      {...base}
      choices={[
        { label: "A", facts: ["Cheap"] },
        { label: "B", facts: ["Slow"] },
      ]}
      recommended={[0]}
      grade={2}
    />,
  )
  const [one, two] = view.getAllByTestId("choice-head") as HTMLElement[]
  expect(one?.getAttribute("aria-expanded")).toBe("true")
  rtl.fireEvent.click(one as HTMLElement)
  rtl.fireEvent.click(two as HTMLElement)
  expect(one?.getAttribute("aria-expanded")).toBe("false")
  expect(two?.getAttribute("aria-expanded")).toBe("true")
})

test("a single question may list its recommended choices first; a batch keeps the agent's order", () => {
  const choices = [{ label: "First" }, { label: "Second" }]
  const inOrder = rtl.render(<ChoiceList {...base} choices={choices} recommended={[1]} grade={1} />)
  expect(inOrder.getAllByTestId("choice").map((row) => row.textContent)).toEqual([
    "1First",
    "2RecommendedSecond",
  ])
  inOrder.unmount()
  const recommendedFirst = rtl.render(
    <ChoiceList {...base} choices={choices} recommended={[1]} grade={1} inOrder={false} />,
  )
  expect(recommendedFirst.getAllByTestId("choice").map((row) => row.textContent)).toEqual([
    "1RecommendedSecond",
    "2First",
  ])
})

test("the answer given now is marked with a check when it is changed", () => {
  const view = rtl.render(
    <ChoiceList {...base} choices={plain} recommended={[]} grade={1} chosen={1} />,
  )
  const rows = view.getAllByTestId("choice")
  expect(rows[0]?.getAttribute("aria-current")).toBeNull()
  expect(rows[1]?.getAttribute("aria-current")).toBe("true")
  expect(rows[1]?.querySelector(".cl-chosen")).not.toBeNull()
  expect(rows[0]?.querySelector(".cl-chosen")).toBeNull()
})

test("a Plan call's labels are Markdown: code and bold are drawn", () => {
  const choices = [{ label: "Keep serving: bill at the **tier** price, `gateway/limit`" }]
  const view = rtl.render(
    <ChoiceList {...base} choices={choices} recommended={[0]} grade={1} markdown />,
  )
  const label = view.getByTestId("choice").querySelector(".cl-label")
  expect(label?.querySelector("strong")?.textContent).toBe("tier")
  expect(label?.querySelector("code")?.textContent).toBe("gateway/limit")
})

test("a choice's screen is drawn under its facts at any grade, and only when the card can draw one", () => {
  const screens: QuestionChoice[] = [
    { label: "One page", facts: ["All use at a glance"], artifact: "artifacts/limits-page.html" },
    { label: "A tab per meter", artifact: "artifacts/limits/tabs.html#use" },
  ]
  const screen = mock((reference: string) => <div data-testid="screen">{reference}</div>)
  const view = rtl.render(
    <ChoiceList {...base} choices={screens} recommended={[0]} grade={1} screen={screen} />,
  )
  // The recommended row is open: its screen stands in its body, before Choose this.
  const open = view.getAllByTestId("choice")[0] as HTMLElement
  const body = open.querySelector(".cl-body") as HTMLElement
  expect(rtl.within(body).getByTestId("screen").textContent).toBe("artifacts/limits-page.html")
  expect(body.lastElementChild?.className).toBe("cl-go")
  // The other choice has only a screen: it still opens, and shows it.
  expect(view.getAllByTestId("screen")).toHaveLength(1)
  rtl.fireEvent.click(view.getAllByTestId("choice-head")[1] as HTMLElement)
  expect(view.getAllByTestId("screen").map((el) => el.textContent)).toEqual([
    "artifacts/limits-page.html",
    "artifacts/limits/tabs.html#use",
  ])
  view.unmount()
  // A card that cannot draw screens (the terminal's preview, a Plan call) keeps plain rows.
  const bare = rtl.render(
    <ChoiceList
      {...base}
      choices={[{ label: "A", artifact: "artifacts/a.html" }, { label: "B" }]}
      recommended={[0]}
      grade={1}
    />,
  )
  expect(bare.getAllByTestId("choice")[0]?.tagName).toBe("BUTTON")
  expect(bare.queryByTestId("screen")).toBeNull()
})
