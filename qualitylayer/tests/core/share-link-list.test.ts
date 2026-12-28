import { expect, test } from "bun:test"
import { findLinks, isLinkShow, pagesOfLinks } from "../../src/core/share/link-list.ts"
import type { SharedLink } from "../../src/core/share/types.ts"

const NOW = 1_000_000_000_000
const DAY = 86_400_000
const link = (id: string, more: Partial<SharedLink> = {}): SharedLink => ({
  ...{ id, url: `https://${id}.shipstatic.com/`, page: "p/tide", title: "Tide table" },
  ...{ projectId: "p", projectName: "acme/payments", kind: "plan", round: 1, pages: 1 },
  ...{ at: NOW, ends: null, locked: false, deletable: true },
  ...more,
})
const ids = (links: SharedLink[]) => links.map(({ id }) => id)

test("a filter shows only links that still work", () => {
  const links = [
    link("calm-river"),
    link("shut-lake", { locked: true }),
    link("soon-gone", { ends: NOW + 2 * DAY }),
    link("over-now", { ends: NOW }),
    link("late-sail", { far: true, locked: true, ends: NOW + 30 * DAY }),
  ]
  const shown = (show?: Parameters<typeof findLinks>[1]["show"]) =>
    ids(findLinks(links, { now: NOW, ...(show ? { show } : {}) }))
  expect(shown()).toEqual(["calm-river", "shut-lake", "soon-gone", "late-sail"])
  expect(shown("tidy")).toEqual(["calm-river"])
  expect(shown("open")).toEqual(["calm-river", "soon-gone"])
  expect(shown("locked")).toEqual(["shut-lake", "late-sail"])
  expect(shown("none")).toEqual(["calm-river", "shut-lake"])
  expect(shown("week")).toEqual(["soon-gone"])
  expect(shown("far")).toEqual(["late-sail"])
  expect(isLinkShow("toString")).toBe(false)
})

test("a search asks for every word, and in the address only for a longer one", () => {
  const links = [link("calm-river-22"), link("late-sail-40", { round: 2, title: "Ebb" })]
  const found = (query: string) => ids(findLinks(links, { query, now: NOW }))
  expect(found("  TABLE payments ")).toEqual(["calm-river-22"])
  expect(found("plan version 2")).toEqual(["late-sail-40"])
  expect(found("late-sail")).toEqual(["late-sail-40"])
  expect(found("22")).toEqual([])
  expect(found("nothing")).toEqual([])
})

test("links of one page stand together, the newest first", () => {
  const links = [link("a", { at: 1 }), link("b", { at: 3, page: "p/ebb" }), link("c", { at: 2 })]
  expect(pagesOfLinks(links).map((page) => ids(page))).toEqual([["b"], ["c", "a"]])
})
