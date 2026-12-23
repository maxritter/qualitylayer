// What a full-length page tells the App, checked before anything uses it: the page runs its own
// scripts, so anything could be in these messages.

import { expect, test } from "bun:test"
import { readBridge } from "../../src/ui/artifact/artifact-frame-bridge.ts"

const say = (data: Record<string, unknown>) => readBridge({ type: "ql:artifact", ...data })

test("a part that leads to its code names a file and nothing else", () => {
  expect(say({ kind: "code", path: "src/a.ts" })).toEqual({ kind: "code", path: "src/a.ts" })
  for (const path of ["", 3, null, "x".repeat(401)]) expect(say({ kind: "code", path })).toBeNull()
})

test("headings come with the layout; a malformed one is left out", () => {
  const said = say({
    kind: "layout",
    size: { width: 900, height: 1200 },
    sections: [],
    headings: [
      { text: "How it works", level: 2, top: 300 },
      { text: "", level: 2, top: 1 },
      { text: "Deep", level: 5, top: 1 },
      "x",
    ],
  })
  expect(said).toMatchObject({
    kind: "layout",
    layout: { headings: [{ text: "How it works", level: 2, top: 300 }] },
  })
})

test("the files a page names come with the layout; a malformed one is left out", () => {
  const code = [{ path: "src/a.ts", top: 120 }, { path: "", top: 1 }, { path: "src/b.ts" }, 4]
  expect(say({ kind: "layout", size: { width: 900, height: 900 }, code })).toMatchObject({
    layout: { code: [{ path: "src/a.ts", top: 120 }] },
  })
})

test("a located comment has a box, unless its place is gone", () => {
  expect(
    say({
      kind: "located",
      places: [
        { key: "a", how: "element", x: 10, y: 20, width: 30, height: 40, hidden: true },
        { key: "b", how: "gone" },
        { key: "c", how: "section" },
        { key: "", how: "gone" },
        { key: "d", how: "somewhere", x: 1, y: 1, width: 1, height: 1 },
      ],
    }),
  ).toEqual({
    kind: "located",
    places: [
      { key: "a", how: "element", box: { x: 10, y: 20, width: 30, height: 40 }, hidden: true },
      { key: "b", how: "gone" },
    ],
  })
  expect(say({ kind: "located", places: "all" })).toBeNull()
})
