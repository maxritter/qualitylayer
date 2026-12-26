import { expect, test } from "bun:test"
import { changesMessage } from "../../src/core/artifact/page-changes.ts"
import type { Comment } from "../../src/core/gate/comments.ts"
import type { ArtifactMark } from "../../src/ui/artifact/ArtifactPageFrame.tsx"
import {
  anchorOf,
  isPlaceOf,
  placeOfComment,
  placesOf,
} from "../../src/ui/steps/stop/page-comments.ts"

const mark = (patch: Partial<ArtifactMark>): ArtifactMark =>
  ({ mark: "element", x: 10.4, y: 20.6, quote: "", ...patch }) as ArtifactMark
const comment = (patch: Partial<Comment>): Comment =>
  ({
    id: "c1",
    doc: "artifacts/page-verify.html",
    quote: "",
    remark: "Say who",
    created: 1,
    ...patch,
  }) as Comment

test("a comment whose record holds no other places, or none at all, is still asked for", () => {
  const spot = { x: 1, y: 2, section: "Costs", places: null }
  const comments = [{ spot }, { spot: null }].map((each) => comment(each as never))
  expect(placesOf(comments)).toHaveLength(1)
})

test("a comment keeps the words selected and every place chosen", () => {
  const first = mark({ section: "Costs", width: 100, height: 20 })
  const words = mark({ mark: "text", quote: "from 10:05", y: 300 })
  const anchor = anchorOf({ ...words, controls: { places: [first, words] } } as never)
  expect(anchor).toEqual({
    x: 10,
    y: 300,
    kind: "text",
    quote: "from 10:05",
    places: [
      {
        x: 10,
        y: 21,
        section: "Costs",
        kind: "element",
        rect: { x: 10, y: 21, width: 100, height: 20 },
      },
    ],
  })
  const asked = placesOf([comment({ spot: anchor })])
  expect(asked.map(({ key }) => key)).toEqual(["c1", "c1#1"])
  expect(asked[0]?.quote).toBe("from 10:05")
  expect(asked.every(({ key }) => isPlaceOf(key, "c1"))).toBe(true)
  expect(isPlaceOf("c10", "c1")).toBe(false)
})

test("its row names the words and how many places go with them", () => {
  const spot = { x: 1, y: 2, kind: "text" as const, quote: "from 10:05", places: [{ x: 3, y: 4 }] }
  expect(placeOfComment(comment({ spot }), []).words).toBe("from 10:05 and 1 more")
  expect(placeOfComment(comment({}), []).words).toBe("The whole page")
  const edits = changesMessage([{ under: "", before: "One", after: "Two" }], { file: "page.html" })
  expect(placeOfComment(comment({ remark: edits }), []).words).toBe("Page edits")
})

test("a comment from before keeps its passage as the words to find", () => {
  const [place] = placesOf([comment({ quote: "an old passage", spot: { x: 1, y: 2 } })])
  expect(place?.quote).toBe("an old passage")
})
