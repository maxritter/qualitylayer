// The unsaved edits of factory.yaml with the App open in two windows: they share one storage, and each
// of them only ever takes away or writes over words it wrote or shows.
import { afterAll, beforeEach, expect, test } from "bun:test"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
type Drafts = typeof import("../../src/ui/factory/factory-drafts.ts")
/** A module of its own for each window, as two pages have. */
const windowOf = (name: string) =>
  import(`../../src/ui/factory/factory-drafts.ts?window=${name}`) as Promise<Drafts>
const a = await windowOf("a")
const b = await windowOf("b")
afterAll(() => unmountDom(rtl))
beforeEach(() => {
  localStorage.clear()
  tellWindows()
})

const KEY = "platform::c::delivery"
/** The browser tells every window but the one that wrote. */
const tellWindows = () =>
  window.dispatchEvent(new StorageEvent("storage", { key: "qualitylayer-factory-drafts" }))
const words = (drafts: Drafts) => drafts.getDraft(KEY)?.content

test("a save in one window leaves what another one wrote meanwhile, also after a reload of it", async () => {
  a.setDraft(KEY, { content: "from a", baseDigest: "one" })
  b.setDraft(KEY, { content: "from b", baseDigest: "one" })
  a.settleDraft(KEY, "from a", "two")
  expect(words(b)).toBe("from b")
  const reloaded = await windowOf("b-again")
  // Its base stays the file it was made from, so its save meets the other one's as a conflict.
  expect(reloaded.getDraft(KEY)).toEqual({ content: "from b", baseDigest: "one" })
  expect(words(a)).toBe("from b")
})

test("its own later words stand on the file just saved", () => {
  a.setDraft(KEY, { content: "sent", baseDigest: "one" })
  a.setDraft(KEY, { content: "sent and more", baseDigest: "one" })
  a.settleDraft(KEY, "sent", "two")
  expect(b.getDraft(KEY)).toEqual({ content: "sent and more", baseDigest: "two" })
  a.settleDraft(KEY, "sent and more", "three")
  expect(words(a)).toBeUndefined()
  expect(words(b)).toBeUndefined()
})

test("Discard takes away only the words it showed, and other factories stay", () => {
  a.setDraft(KEY, { content: "from a", baseDigest: null })
  b.setDraft("platform::c::other", { content: "other", baseDigest: null })
  b.setDraft(KEY, { content: "from b", baseDigest: null })
  a.clearDraft(KEY, "from a")
  expect(words(a)).toBe("from b")
  a.clearDraft(KEY, "from b")
  expect(words(b)).toBeUndefined()
  expect([...a.draftedFactoryIds("platform", "c")]).toEqual(["other"])
})

test("another window's words are told to the page", () => {
  let told = 0
  const stop = a.subscribeDrafts(() => {
    told += 1
  })
  const before = a.draftsVersion()
  b.setDraft(KEY, { content: "from b", baseDigest: null })
  tellWindows()
  expect(told).toBe(1)
  expect(a.draftsVersion()).not.toBe(before)
  stop()
  tellWindows()
  expect(told).toBe(1)
})

test("without storage a window still remembers its own", () => {
  const { setItem } = Storage.prototype
  Storage.prototype.setItem = () => {
    throw new Error("blocked")
  }
  try {
    a.setDraft(KEY, { content: "kept here", baseDigest: null })
    expect(words(a)).toBe("kept here")
  } finally {
    Storage.prototype.setItem = setItem
  }
})
