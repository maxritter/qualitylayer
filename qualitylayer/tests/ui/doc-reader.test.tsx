import { afterAll, afterEach, expect, test } from "bun:test"
import { marked } from "marked"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const { selectedContextPassage } = await import("../../src/ui/reader/selected-passage.ts")
const rtl: Rtl = await mountDom()
const { DocReader, readerDimmed, toBlocks, rangeOfQuote, sanitize } = await import(
  "../../src/ui/reader/DocReader.tsx"
)

test("a rendered selection captures bounded context and its heading without comment controls", () => {
  const view = rtl.render(
    <DocReader
      markdown={"## Second\n\nSecond choice. Keep it local. Beta."}
      theme="light"
      loadArtifact={async () => ""}
    />,
  )
  const paragraph = view.getByText("Second choice. Keep it local. Beta.")
  const text = paragraph.firstChild as Text
  const selection = window.getSelection() as Selection
  const range = document.createRange()
  range.setStart(text, 15)
  range.setEnd(text, 29)
  selection.removeAllRanges()
  selection.addRange(range)
  expect(selectedContextPassage(selection)).toEqual({
    quote: "Keep it local.",
    before: "Second choice. ",
    after: " Beta.",
    section: "second",
  })
  selection.removeAllRanges()
})

test("a composed step heading keeps its document section separate from its jump target and counts", () => {
  const view = rtl.render(
    <div data-testid="step-page">
      <h2 id="sp-done-means-h" data-passage-section="done-means">
        Done means <span>3</span>
      </h2>
      <div data-block-key="done-means-1">
        <p>The version has no v prefix.</p>
      </div>
    </div>,
  )
  const text = view.getByText("The version has no v prefix.").firstChild as Text
  const range = document.createRange()
  range.selectNodeContents(text)
  const selection = window.getSelection() as Selection
  selection.removeAllRanges()
  selection.addRange(range)
  expect(selectedContextPassage(selection)?.section).toBe("done-means")
  selection.removeAllRanges()
})

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

test("context highlights the second occurrence within a single paragraph", () => {
  const host = document.createElement("p")
  host.textContent = "First. Same words. Second. Same words. End."
  const range = rangeOfQuote(host, "Same words.", { before: "Second. ", after: " End." })
  expect(range?.startOffset).toBe(27)
  expect(range?.toString()).toBe("Same words.")
})

for (const gap of ["  ", "\t\t", "\n \t"] as const) {
  test(`quote highlighting maps collapsed ${JSON.stringify(gap)} back to raw text offsets`, () => {
    const host = document.createElement("p")
    host.textContent = `foo${gap}bar`
    const range = rangeOfQuote(host, "bar")
    expect(range?.toString()).toBe("bar")
    expect(range?.startOffset).toBe(3 + gap.length)
    expect(range?.endOffset).toBe(host.textContent.length)
  })
}

test("quote highlighting collapses whitespace across inline nodes without changing the range text", () => {
  const host = document.createElement("p")
  const middle = document.createElement("em")
  middle.textContent = "\t "
  const last = document.createElement("strong")
  last.textContent = "bar"
  host.append(document.createTextNode("foo "), middle, last)
  const range = rangeOfQuote(host, "foo bar")
  expect(range?.toString()).toBe("foo \t bar")
  expect(range?.startContainer).toBe(host.firstChild as Text)
  expect(range?.startOffset).toBe(0)
  expect(range?.endContainer).toBe(last.firstChild as Text)
  expect(range?.endOffset).toBe(3)
})

test("context and Markdown fallback retain the exact quote after repeated whitespace", () => {
  const host = document.createElement("p")
  host.textContent = "First.\tSame words.\nSecond.\t\tSame words.\tEnd."
  const range = rangeOfQuote(host, "**Same words.**", { before: "Second. ", after: " End." })
  expect(range?.toString()).toBe("Same words.")
  expect(range?.startOffset).toBe(host.textContent.lastIndexOf("Same words."))
  expect(rangeOfQuote(host, "Words no longer here")).toBeNull()
})

test("inline paths wrap at separators without changing quotes, escaping or fenced code", () => {
  const path = "qualitylayer/tests/fixtures/browser/supporting-briefs/"
  const unsafe = "src/<script>alert(1)</script>/some-file.ts"
  const view = rtl.render(
    <DocReader
      markdown={`Use \`${path}\` and \`--task\`.\n\nKeep \`${unsafe}\` literal.\n\n\`\`\`text\n${path}\n\`\`\``}
      theme="light"
      loadArtifact={async () => ""}
    />,
  )
  const codes = [...view.container.querySelectorAll(":not(pre) > code")]
  const code = codes.find((el) => el.textContent === path) as HTMLElement
  expect(code).toBeTruthy()
  expect(code.querySelector("wbr")).not.toBeNull()
  expect(rangeOfQuote(code, path)?.toString()).toBe(path)
  expect(codes.find((el) => el.textContent === "--task")?.querySelector("wbr")).toBeNull()
  expect(codes.find((el) => el.textContent === unsafe)?.querySelector("script")).toBeNull()
  expect(view.container.querySelector("script")).toBeNull()
  const fenced = `\`\`\`text\n${path}\n\`\`\``
  const fence = toBlocks(fenced).find((block) => block.kind === "html")
  expect(fence?.text).toContain(path)
  expect(fence?.kind === "html" ? fence.html : "").toBe(sanitize(marked.parse(fenced) as string))
  expect(fence?.kind === "html" ? fence.html : "").not.toContain("<wbr")
})

const IMPLEMENT = `# Implement

## Program design

### What the waiter returns

| Event | Result |
| --- | --- |
| answer | wake the agent |

## Slice 1: The risky hook

**Risky:** changes the hook for every agent
`

const PLAN = `# Plan

## What the Plan rests on

### What the waiter returns

| Event | Result |
| --- | --- |
| answer | wake the agent |

## Engineering decisions

### One hook serves every agent

**Look here:** risky · the shared hook needs a review before the build.
`

const reader = (at?: string, _path = "docs/plans/task/01-plan.md", markdown = PLAN) => (
  <DocReader markdown={markdown} theme="light" loadArtifact={async () => ""} at={at} />
)

test("the Reader holds the whole Plan open: no section folds for being settled, a target needs no reveal", () => {
  const view = rtl.render(reader())
  expect(view.queryByTestId("settled-section")).toBeNull()
  expect(view.getByTestId("doc-reader").textContent).toContain("wake the agent")
  view.rerender(reader("what-the-waiter-returns"))
  expect(view.queryByTestId("settled-section")).toBeNull()
  expect(view.getByTestId("doc-reader").textContent).toContain("wake the agent")
})

test("the Reader dims only the working sections, never a lead-folded one", () => {
  const dimmed = readerDimmed({
    name: "01-plan.md",
    role: "plan",
    preamble: "",
    sections: [
      { title: "Risks", markdown: "## Risks\n", show: "lead-folded", writer: "agent" },
      {
        title: "Patterns to follow",
        markdown: "## Patterns to follow\n",
        show: "detail",
        writer: "agent",
      },
      { title: "Interface", markdown: "## Interface\n", show: "lead", writer: "agent" },
    ],
  })
  expect([...(dimmed ?? [])]).toEqual(["patterns to follow"])
})

test("the Implement file's engineering risk stays readable without human review marks or settled folds", () => {
  const view = rtl.render(
    reader("what-the-waiter-returns", "docs/plans/task/02-implement.md", IMPLEMENT),
  )
  expect(view.queryByTestId("settled-section")).toBeNull()
  expect(view.getByTestId("doc-reader").textContent).toContain("wake the agent")
  expect(view.getByTestId("doc-reader").textContent).toContain("changes the hook for every agent")
  expect(view.container.querySelector(".sp-chips")).toBeNull()
})

test("the Reader uses the outline's unique target for jumps and selected passages", () => {
  const markdown = "## API 日本\n\nTokyo\n\n## API 中国\n\nBeijing\n\n### API 中国\n\nDetails"
  const view = rtl.render(reader("api-中国~2", undefined, markdown))
  const target = view.container.querySelector(".jump-target")
  expect(target?.getAttribute("data-passage-section")).toBe("api-中国~2")
  expect(target?.textContent?.trim()).toBe("API 中国")
  const section = (text: string) =>
    view.getByText(text).closest("[data-passage-section]")?.getAttribute("data-passage-section")
  expect(section("Details")).toBe("api-中国~2")
  expect(section("Beijing")).toBe("api-中国")
})
