// A comment made on a block of a step page names the document heading it sits under, the slug the
// server looks for in the file. A step page's Part heading and a Fold's summary carry that slug
// beside their own page ids (`bd-sec-…`); in the Reader the heading's id is the slug.

import { afterAll, afterEach, expect, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { passageSection } = await import("../../src/ui/reader/DocReader.tsx")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

const block = (container: HTMLElement, text: string): Element => {
  const found = [...container.querySelectorAll("[data-comment-source]")].find((el) =>
    el.textContent?.includes(text),
  )
  if (found === undefined) throw new Error(`No block holding ${text}`)
  return found
}

test("in the Reader the heading's own id or slug is still the section", () => {
  const view = rtl.render(
    <div data-testid="doc-reader">
      <h2 id="done-means">Done means</h2>
      <div data-comment-source="1. The binary prints its version.">The binary prints it</div>
      <h2>Decided with you</h2>
      <div data-comment-source="| 1 | Where | Root |">Where the flag lives</div>
    </div>,
  )
  const root = view.container
  expect(passageSection(block(root, "The binary prints it"))).toBe("done-means")
  expect(passageSection(block(root, "Where the flag lives"))).toBe("decided-with-you")
})

test("a step page's synthetic title and UI headings cannot invent a document section", () => {
  const quote = "## Problem The CLI cannot print its version."
  const view = rtl.render(
    <div data-testid="step-page">
      <h1>Fixture task title</h1>
      <h2>Overview</h2>
      <div data-comment-source={quote}>The CLI cannot print its version.</div>
    </div>,
  )
  const passage = block(view.container, "The CLI cannot print")
  expect(passageSection(passage)).toBeUndefined()
  expect(passage.getAttribute("data-comment-source")).toBe(quote)
})

test("step passages keep source-backed headings across UI headings and ignore later sections", () => {
  const view = rtl.render(
    <div data-testid="step-page">
      <h1>Fixture task title</h1>
      <h2 data-passage-section="problem">Problem</h2>
      <h3>Generated hints</h3>
      <div data-comment-source="A literal passage">A literal passage</div>
      <h2 data-passage-section="scope">Scope</h2>
    </div>,
  )
  const passage = block(view.container, "A literal passage")
  expect(passageSection(passage)).toBe("problem")
  passage.setAttribute("data-passage-section", "decided-with-you")
  expect(passageSection(passage)).toBe("decided-with-you")
})

test("the Reader retains ordinary unmarked Markdown title inference", () => {
  const view = rtl.render(
    <div data-testid="doc-reader">
      <h1>Document title</h1>
      <div data-comment-source="The introduction">The introduction</div>
    </div>,
  )
  expect(passageSection(block(view.container, "The introduction"))).toBe("document-title")
})
