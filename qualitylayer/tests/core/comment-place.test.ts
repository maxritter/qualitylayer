import { expect, test } from "bun:test"
import { lineOf } from "../../src/core/gate/comment-listing.ts"
import type { Comment } from "../../src/core/gate/comment-types.ts"

const on = (spot: object) =>
  lineOf({ id: "c1", doc: "a.html", quote: "", remark: "why?", created: 1, spot } as Comment)

test("a comment's place names what is known of it, and nothing that is empty or null", () => {
  const at = { x: 2, y: 1 }
  expect(on({ ...at, section: "Heading", quote: null })).toBe('- c1 (on "Heading"): why?')
  expect(on({ ...at, section: "Heading", quote: "two  words" })).toBe(
    '- c1 (on "Heading": "two words"): why?',
  )
  expect(on({ ...at, section: "  " })).toBe("- c1: why?")
})
