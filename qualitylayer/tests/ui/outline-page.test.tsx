// A factory's page (step-page/page/OutlinePage.tsx) lays its sections out as the outline says: halves
// in pairs, folds in one frame, groups under their heading; and no format drops what an agent wrote.

import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { FORMAT_GROUPS } from "../../src/core/factory/page-formats.ts"
import { pageEntries, parsePageOutline } from "../../src/core/factory/page-outline.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { OutlineSections } = await import("../../src/ui/step-page/page/OutlinePage.tsx")

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

const state = { title: "Export", closed: false, step: "plan", headings: {} } as never

function draw(outline: string, written: Record<string, string>) {
  const parsed = parsePageOutline(`# Plan\n${outline}`, "plan")
  expect(parsed.problems).toEqual([])
  return rtl.render(
    <OutlineSections
      entries={pageEntries(parsed, "plan").filter((entry) => entry.part === null)}
      part={() => null}
      markdownOf={(title) =>
        written[title] === undefined ? undefined : `## ${title}\n\n${written[title]}\n`
      }
      state={state}
      mode="live"
      live={undefined}
    />,
  ).container
}
const titles = (root: Element | null | undefined) =>
  [...(root?.querySelectorAll("[data-section]") ?? [])].map((each) =>
    each.getAttribute("data-section"),
  )

describe("a factory's page", () => {
  test("two halves in a row share a line; one whose neighbour is left out takes the width", () => {
    const outline = "## A (half)\n## B (half, only if needed)\n## C (half)\n## D\n## E (half)\n"
    const both = draw(outline, { A: "a", B: "b", C: "c", D: "d", E: "e" })
    expect([...both.querySelectorAll(".pg-halves")].map(titles)).toEqual([["A", "B"]])
    rtl.cleanup()
    const without = draw(outline, { A: "a", C: "c", D: "d", E: "e" })
    expect([...without.querySelectorAll(".pg-halves")].map(titles)).toEqual([["A", "C"]])
  })

  test("a folded group stands with the folds beside it and names its sections", () => {
    const page = draw("## A (folded)\n# More (folded)\n## B\n## C (only if needed)\n", {
      A: "a",
      B: "b",
    })
    const frame = page.querySelector(".bd-foldgroup")
    expect(titles(frame)).toEqual(["A", "B"])
    expect(frame?.querySelector('[data-fold="More"] summary')?.textContent).toContain("B")
    expect(page.textContent).not.toContain("not written")
  })

  test("a group whose sections are all left out draws nothing", () => {
    const page = draw("## A\n# More\n## B (only if needed)\n", { A: "a" })
    expect(page.textContent).not.toContain("More")
  })

  test.each(FORMAT_GROUPS.flatMap((group) => [...group.formats]))(
    "%s draws words that do not fit it as written",
    (format) => {
      const page = draw(`## A (${format})\n`, { A: "Only a plain sentence." })
      expect(page.textContent).toContain("Only a plain sentence.")
    },
  )

  test("a ticked box says ticked, never passed", () => {
    const page = draw("## A (checklist)\n", { A: "- [x] Finance knows\n- [ ] Support knows" })
    expect([...page.querySelectorAll("li")].map((each) => each.textContent)).toEqual([
      "Ticked: Finance knows",
      "Open: Support knows",
    ])
  })
})
