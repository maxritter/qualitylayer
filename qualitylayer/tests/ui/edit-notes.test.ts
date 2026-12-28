// What Done says and sends, which comment stands on a part of the page, and where a text's tools stand.

import { expect, test } from "bun:test"
import {
  type EditNote,
  editCount,
  editHint,
  editMessage,
  finishWords,
  noteAt,
  notePins,
  notePlaces,
  withNote,
} from "../../src/ui/artifact/edit/edit-notes.ts"
import { spotPlace } from "../../src/ui/artifact/edit/spot-place.ts"
import { sendsOf } from "../../src/ui/artifact/edit/use-edit-delivery.ts"

const mark = (x: number, name: string) => ({
  mark: "element" as const,
  ...{ x, y: 20, width: 120, height: 30 },
  quote: name,
  path: ["Card", name],
  boxes: [],
})
const note = (id: string, text: string, x = 10): EditNote => ({
  ...{ id, text, files: [], variation: false },
  places: [mark(x, `Part ${id}`)],
})
const CHANGE = { under: "Costs", before: "Pay per seat", after: "Pay per request" }

test("the count and the button say what Done does with it", () => {
  expect(editCount(0, 0)).toBe("")
  expect(editCount(1, 0)).toBe("1 edit")
  expect(editCount(2, 1)).toBe("2 edits · 1 comment")
  expect(finishWords(0, 0, "now").label).toBe("Done")
  expect(finishWords(1, 1, "now")).toMatchObject({ label: "Done and send", note: null })
  expect(finishWords(0, 1, "decision")).toMatchObject({
    label: "Done",
    note: "Comments go with your decision",
  })
  expect(finishWords(1, 0, "decision").note).toBeNull()
  expect(finishWords(1, 0, "nobody")).toMatchObject({ label: "Done", title: "Keep the edits" })
})

test("edits alone go to an agent at work and start none; a comment always goes", () => {
  const tell = { agentName: "Codex", request: () => ({}), send: async () => ({}) }
  const at = (listening: boolean) => ({ ...tell, listening }) as never
  expect(sendsOf(at(false), 0)).toBe("nobody")
  expect(sendsOf(at(true), 0)).toBe("now")
  expect(sendsOf(at(false), 1)).toBe("now")
  expect(sendsOf(undefined, 1)).toBe("nobody")
})

test("one message holds the edits and each comment with its place", () => {
  const one = editMessage([note("a", "Shorter ")], [], "x.html")
  expect(one).toBe("Shorter")
  expect(editMessage([], [CHANGE], "x.html")).toContain("After: Pay per request")
  const all = editMessage(
    [note("a", "Shorter"), { ...note("b", "Try green"), variation: true }],
    [CHANGE],
    "x.html",
  )
  expect(all).toContain("I changed a text on x.html myself.")
  expect(all).toContain("1. Card › Part a\n   Shorter")
  expect(all).toContain("2. Card › Part b\n   Try green\n   \n   Make this a variation")
})

test("a comment keeps its place when the text around it moves", () => {
  const notes = [note("a", "One"), note("b", "Two", 200)]
  const [first] = notePlaces(notes)
  const located = [
    {
      key: first?.key ?? "",
      how: "element" as const,
      box: { x: 10, y: 90, width: 120, height: 30 },
    },
  ]
  expect(notePins(notes, located).map(({ num, x, y }) => [num, x, y])).toEqual([
    [1, 10, 90],
    [2, 200, 20],
  ])
  expect(noteAt(notes, located, { x: 11, y: 91, width: 120, height: 30 })?.id).toBe("a")
  expect(noteAt(notes, located, { x: 10, y: 20, width: 120, height: 30 })).toBeUndefined()
  expect(withNote(notes, { ...note("a", "Changed") }).map(({ text }) => text)).toEqual([
    "Changed",
    "Two",
  ])
})

test("the tools of a text stand above it, below it where there is no room, and never on it", () => {
  const room = { scale: 1, size: { width: 200, height: 38 }, stage: { width: 600, height: 900 } }
  const box = { x: 40, y: 200, width: 300, height: 24 }
  expect(spotPlace(box, { ...room, top: 0 })).toEqual({ left: 40, top: 152 })
  // Scrolled so that the text is the first line on the screen.
  expect(spotPlace(box, { ...room, top: 190 })).toEqual({ left: 40, top: 234 })
  expect(spotPlace({ ...box, y: 10 }, { ...room, top: 0 }).top).toBe(44)
  expect(spotPlace({ ...box, x: 560 }, { ...room, top: 0 }).left).toBe(400)
  expect(spotPlace(box, { ...room, scale: 2, top: 0 })).toEqual({ left: 80, top: 352 })
})

test("the hint offers to rewrite a text only where the page can be rewritten", () => {
  expect(editHint({ commentsOnly: false })).toStartWith("Click a text to rewrite it")
  expect(editHint({ commentsOnly: true })).toBe("Click anything to say what should change")
})
