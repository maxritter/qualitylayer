import { expect, test } from "bun:test"
import { missingTargets } from "../../src/core/artifact/missing-targets.ts"

const page = (body: string) =>
  missingTargets(
    `<!doctype html><svg><symbol id="there"></symbol><linearGradient id="fade"/></svg>${body}`,
  )

test("an icon, a gradient or an arrowhead that nothing on the page defines is named with its uses", () => {
  const found = page(`
    <svg><use href="#gone"/><use xlink:href="#gone"/></svg>
    <svg><path marker-end="url(#arrow)"/></svg>
    <p style="fill: url('#shade')"></p>`)
  expect(found.map((finding) => finding.message.split(",")[0])).toEqual([
    "#gone is used 2 times",
    "#arrow is used once",
    "#shade is used once",
  ])
  expect(new Set(found.map((finding) => finding.rule))).toEqual(new Set(["missing-target"]))
})

test("what the page defines, a plain link and another file's icon are no finding", () => {
  expect(
    page(`
      <svg><use href="#there"/><use href="icons.svg#other"/><path fill="url(#fade)"/></svg>
      <a href="#elsewhere">Part</a>`),
  ).toEqual([])
})
