import { expect, test } from "bun:test"
import { matrixViews } from "../../src/cli/commands/artifact-render.ts"

test("default surfaces retain both themes and phone, desktop-only designs use a compact desktop", () => {
  const widths = (html: string) => matrixViews(1440, html).map((v) => [v.width, v.theme])
  expect(widths("")).toEqual([
    [1440, "light"],
    [1440, "dark"],
    [390, "light"],
    [390, "dark"],
  ])
  expect(widths('<meta name="ql:surface" content="desktop">')).toEqual([
    [1440, "light"],
    [1440, "dark"],
    [1024, "light"],
    [1024, "dark"],
  ])
  expect(
    matrixViews(1024, '<meta name="ql:surface" content="desktop">').map((v) => v.width),
  ).toEqual([1024, 1024, 1440, 1440])
})
