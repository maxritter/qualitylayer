import { expect, test } from "bun:test"
import { typedAfter } from "../../src/cli/hidden-line.ts"

const typed = (...sent: string[]) => {
  let line = ""
  for (const piece of sent) {
    const next = typedAfter(line, piece)
    if (next.end) return next
    line = next.line
  }
  return { line }
}

test("a line is typed, mended and pasted as on any prompt", () => {
  expect(typed("a", "b", "\u007f", "c", "\r")).toEqual({ line: "ac", end: "enter" })
  expect(typed("\u001b[200~ship-12\u001b[201~", "\n")).toEqual({ line: "ship-12", end: "enter" })
  expect(typed("ship-12\rmore")).toEqual({ line: "ship-12", end: "enter" })
  expect(typed("a", "\u001b[D", "b")).toEqual({ line: "ab" })
})

test("Escape, Ctrl-C and Ctrl-D leave", () => {
  for (const key of ["\u001b", "\u0003", "\u0004"]) expect(typed("a", key).end).toBe("leave")
})
