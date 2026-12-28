import { expect, test } from "bun:test"
import { readableFigures } from "../../src/server/export-figures.ts"

const picture =
  '<p><img src="data:image/png;base64,AAAA" alt="Wide diagram" data-export-scale="2"></p>'

test("wide diagram retains its overview and readable overlapping source-order sheets", () => {
  const html = readableFigures(`<p>Before</p>${picture}<p>After</p>`, () => ({
    width: 4778,
    height: 520,
  }))
  expect(html.match(/class="export-detail"/g)).toHaveLength(4)
  expect(html).toContain("Figure 1 · overview")
  expect(html).toContain("background-size:2389px 260px")
  expect(html).toContain("background-position:-640px -0px")
  expect(html.indexOf("overview")).toBeLessThan(html.indexOf("detail 1 of 4"))
  expect(html.indexOf("detail 4 of 4")).toBeLessThan(html.indexOf("After"))
  expect(html).toContain('alt="Wide diagram"')
})

test("a screenshot stands once, whatever its size, and only a tall one is held to a page", () => {
  const screenshot = '<p><img src="data:image/png;base64,AAAA" alt="The finished app"></p>'
  const at = (width: number, height: number) =>
    readableFigures(screenshot, () => ({ width, height }))
  expect(at(2880, 1800)).toBe(screenshot)
  expect(at(780, 1688)).toContain('data-export-page=""')
  // A whole page captured from top to bottom runs on over the pages at full width.
  expect(at(2880, 12_000)).toBe(screenshot)
})

test("a document with more diagrams than detail panels keeps every overview and never fails", () => {
  const html = readableFigures(picture.repeat(50), () => ({ width: 4778, height: 520 }))
  expect(html.match(/<img /g)).toHaveLength(50)
  expect(html.match(/class="export-detail"/g)).toHaveLength(128)
})

test("normal figures need no extra sheets and tall figures continue from top to bottom", () => {
  expect(readableFigures(picture, () => ({ width: 1200, height: 800 }))).not.toContain(
    "export-detail",
  )
  const tall = readableFigures(picture, () => ({ width: 800, height: 5000 }))
  expect(tall.match(/class="export-detail"/g)).toHaveLength(3)
  expect(tall).toContain("row 3/3, column 1/1")
  expect(tall).toContain("background-position:-0px -1620px")
})
