// Settings › Sharing: the links by the page they show, what a long list adds, deleting one or many
// with an honest account of what is left, and the optional ShipStatic key.

import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test"
import type { SharedLink } from "../../src/core/share/types.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { SharingTab } = await import("../../src/ui/settings/sharing/Sharing.tsx")
const { shareKeyApi, shareLinksApi } = await import("../../src/ui/api-share.ts")
const { ApiError } = await import("../../src/ui/http.ts")

const DAY = 86_400_000
const NOW = Date.now()
const link = (id: string, more: Partial<SharedLink> = {}): SharedLink => ({
  ...{ id, url: `https://${id}.shipstatic.com/`, page: id, title: `Page ${id}` },
  ...{ projectId: "pay", projectName: "acme/payments", kind: "plan", round: 1, pages: 1 },
  ...{ at: NOW, ends: NOW + 7 * DAY, locked: true, passwordKnown: true, deletable: true },
  ...more,
})
const many = (count: number, more: Partial<SharedLink> = {}) =>
  Array.from({ length: count }, (_, at) => link(`n${at}`, { at: NOW - at * 1000, ...more }))
const refusal = (reason: string, message: string) =>
  new ApiError(message, 422, "share_refused", undefined, { reason })

const all = spyOn(shareLinksApi, "all")
const far = spyOn(shareLinksApi, "far")
const changed = spyOn(shareLinksApi, "changed")
const remove = spyOn(shareLinksApi, "remove")
const password = spyOn(shareLinksApi, "password")
const read = spyOn(shareKeyApi, "read")
const save = spyOn(shareKeyApi, "save")
const tryKey = spyOn(shareKeyApi, "test")
const removeKey = spyOn(shareKeyApi, "remove")
const spies = [all, far, changed, remove, password, read, save, tryKey, removeKey]
const copied: string[] = []

beforeEach(() => {
  copied.length = 0
  for (const spy of spies) spy.mockReset()
  far.mockResolvedValue({ links: [] })
  changed.mockResolvedValue({ changed: [] })
  remove.mockResolvedValue({ gone: true })
  read.mockResolvedValue({ key: "••••3a9f" })
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text: string) => void copied.push(text),
      write: async ([item]: ClipboardItem[]) =>
        void copied.push(await (await (item as ClipboardItem).getType("text/plain")).text()),
    },
  })
})
afterEach(() => rtl.cleanup())
afterAll(() => {
  for (const spy of spies) spy.mockRestore()
  unmountDom(rtl)
})

async function show(links: SharedLink[]) {
  all.mockResolvedValue({ key: true, links })
  const view = rtl.render(<SharingTab />)
  await view.findByText(links.length === 0 ? "No link yet" : /online$/)
  await rtl.waitFor(() => expect(view.getByTestId("ship-key").textContent).not.toContain("Looking"))
  return view
}
type View = Awaited<ReturnType<typeof show>>
const click = (view: View, name: string | RegExp) =>
  rtl.fireEvent.click(view.getByRole("button", { name }))
const rows = (view: View) => view.queryAllByTestId("shared-link")
const selection = (view: View) => view.getByTestId("links-selection")

test("one row for each shared page; its earlier links open below it", async () => {
  const view = await show([
    link("v3", { page: "bill", title: "Billing", round: 3 }),
    link("v2", { page: "bill", title: "Billing", round: 2, at: NOW - DAY }),
    link("v1", { page: "bill", title: "Billing", at: NOW - 2 * DAY }),
    link("cart", { title: "Cart", at: NOW - 3 * DAY }),
  ])
  expect(rows(view)).toHaveLength(2)
  expect(rows(view)[0]?.textContent).toContain("Plan, version 3")
  click(view, "2 earlier links")
  expect(rows(view)).toHaveLength(4)
  expect(rows(view)[1]?.textContent).toContain("Plan, version 2")
  expect(view.queryByRole("searchbox", { name: "Find a link" })).toBeNull()
})

test("the search and the filter come once the links outgrow one page, and one click finds the open ones", async () => {
  const links = [
    ...many(10),
    link("open", { title: "Left open", locked: false, ends: null, at: NOW - DAY }),
  ]
  const view = await show(links)
  expect(rows(view)).toHaveLength(10)
  click(view, "Next share page")
  expect(rows(view)[0]?.textContent).toContain("Left open")
  const field = view.getByRole("searchbox", { name: "Find a link" })
  rtl.fireEvent.change(field, { target: { value: "n7.shipstatic" } })
  expect(rows(view)).toHaveLength(1)
  rtl.fireEvent.change(field, { target: { value: "nowhere" } })
  expect(view.getByText("No link matches")).toBeTruthy()
  click(view, "Show all links")
  click(view, "1 open to anyone, no end")
  expect(rows(view)).toHaveLength(1)
  expect(rows(view)[0]?.textContent).toContain("Left open")
})

test("a short list has no tools, but still tells what is open for good", async () => {
  const view = await show([link("a", { locked: false, ends: null }), link("b")])
  expect(view.queryByRole("button", { name: "Select" })).toBeNull()
  expect(view.getByRole("button", { name: "1 open to anyone, no end" })).toBeTruthy()
})

test("link and password are copied by two actions, and the password is fetched only then", async () => {
  password.mockResolvedValue("harbour-moon")
  const view = await show([link("a")])
  click(view, "Copy link")
  await rtl.waitFor(() => expect(copied).toEqual(["https://a.shipstatic.com/"]))
  expect(password).not.toHaveBeenCalled()
  click(view, "Copy password")
  await rtl.waitFor(() => expect(copied[1]).toBe("harbour-moon"))
})

test("a link is deleted in its row after one question; a refusal stays there", async () => {
  remove.mockRejectedValueOnce(refusal("offline", "ShipStatic did not answer."))
  const view = await show([link("a"), link("b", { at: NOW - DAY })])
  const row = () => rtl.within(rows(view)[0] as HTMLElement)
  rtl.fireEvent.click(row().getByRole("button", { name: "Delete link" }))
  expect(row().getByText(/This link will stop working/)).toBeTruthy()
  rtl.fireEvent.click(row().getByRole("button", { name: "Delete link" }))
  expect((await row().findByRole("alert")).textContent).toBe("ShipStatic did not answer.")
  rtl.fireEvent.click(row().getByRole("button", { name: "Delete link" }))
  rtl.fireEvent.click(row().getByRole("button", { name: "Delete link" }))
  await row().findByText("Deleted, the link no longer opens")
})

test("the newest of several asks which: a filter never hides what all of them means", async () => {
  const page = { page: "bill", title: "Billing" }
  const view = await show([
    link("v2", { ...page, round: 2, locked: false, ends: null }),
    link("v1", { ...page, at: NOW - DAY }),
  ])
  click(view, "1 open to anyone, no end")
  expect(rows(view)).toHaveLength(1)
  click(view, "Delete link")
  expect(view.getByRole("button", { name: "Only the newest" })).toBeTruthy()
  click(view, "All 2 links")
  await rtl.waitFor(() => expect(remove.mock.calls.map(([id]) => id)).toEqual(["v1", "v2"]))
})

test("a deletion still under way stays in the list, without buttons", async () => {
  remove.mockResolvedValue({ gone: false })
  const view = await show([link("a")])
  click(view, "Delete link")
  click(view, "Delete link")
  await view.findByText("Deleting. It may still open for a few minutes")
  expect(view.queryByRole("button", { name: "Copy link" })).toBeNull()
  expect(view.getByText("1 online")).toBeTruthy()
})

test("a link of another computer on its way out stays in sight without a key, and is not asked about", async () => {
  read.mockResolvedValue({ key: null })
  all.mockResolvedValue({ key: false, links: [link("late", { far: true, deleting: true })] })
  const waits: unknown[] = []
  const real = globalThis.setTimeout
  const told = (...asked: Parameters<typeof real>) => {
    waits.push(asked[1])
    return real(...asked)
  }
  globalThis.setTimeout = told as typeof real
  const view = rtl.render(<SharingTab />)
  await view.findByText("late.shipstatic.com").finally(() => {
    globalThis.setTimeout = real
  })
  expect(view.getByText("Deleting. It may still open for a few minutes")).toBeTruthy()
  expect(waits).not.toContain(2_000)
})

test("a link made without a key cannot be deleted and says so", async () => {
  const view = await show([link("a", { deletable: false })])
  const trash = view.getByRole("button", { name: /^Delete link\. Made without a key/ })
  expect(trash.getAttribute("aria-disabled")).toBe("true")
  rtl.fireEvent.click(trash)
  expect(view.queryByRole("button", { name: "Keep it" })).toBeNull()
})

test("several: the page's box and each link's own, one question with who can read them, the rest told", async () => {
  const page = { page: "bill", title: "Billing" }
  const links = [
    link("v2", { ...page, round: 2, locked: false, at: NOW + 2000 }),
    link("v1", { ...page, at: NOW + 1000 }),
    ...many(10),
  ]
  const view = await show(links)
  click(view, "Select")
  expect(view.getByText("acme/payments · All 2 links")).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("checkbox", { name: "Select all links of Billing" }))
  expect(selection(view).textContent).toContain("2 selected")
  rtl.fireEvent.click(view.getByRole("checkbox", { name: "Select Billing, Plan, version 1" }))
  expect(selection(view).textContent).toContain("1 selected")
  rtl.fireEvent.click(rtl.within(selection(view)).getByRole("checkbox"))
  expect(selection(view).textContent).toContain("12 selected, 1 of them on other pages")
  click(view, "Delete 12 links")
  expect(selection(view).textContent).toContain("Delete 12 links? 1 is open to anyone.")
  remove.mockImplementation(async (id) => {
    if (id === "n4") throw refusal("refused", "ShipStatic refused it.")
    return { gone: true }
  })
  click(view, "Delete 12")
  await view.findByText("11 deleted, 1 still works.")
  expect(remove).toHaveBeenCalledTimes(12)
  expect(remove).toHaveBeenLastCalledWith("n9", { several: true })
  expect(rows(view)).toHaveLength(1)
  remove.mockResolvedValue({ gone: true })
  click(view, "Try again")
  await view.findByText("1 link deleted")
  click(view, "Done")
  expect(view.getByText("No link yet")).toBeTruthy()
})

test("a wait asked for by ShipStatic ends the run; Stop does too, and it goes on from there", async () => {
  const view = await show(many(11))
  click(view, "Select")
  rtl.fireEvent.click(rtl.within(selection(view)).getByRole("checkbox"))
  remove.mockImplementation(async (id) => {
    if (id === "n2") throw refusal("busy", "Try again in 2 minutes.")
    return { gone: true }
  })
  click(view, "Delete 11 links")
  click(view, "Delete 11")
  await view.findByText("2 deleted, 9 still work.")
  expect(selection(view).textContent).toContain("Try again in 2 minutes.")
  expect(remove).toHaveBeenCalledTimes(3)
  let answer: () => void = () => {}
  remove.mockImplementation(() => new Promise((done) => (answer = () => done({ gone: true }))))
  click(view, "Try again")
  await view.findByText("Deleting 1 of 9")
  click(view, "Stop")
  await rtl.act(async () => answer())
  await view.findByText("1 deleted, 8 still work.")
  expect(view.getByRole("button", { name: "Go on" })).toBeTruthy()
})

test("a run that ends early tells deleted, still being deleted and left apart", async () => {
  const view = await show(many(11))
  click(view, "Select")
  rtl.fireEvent.click(rtl.within(selection(view)).getByRole("checkbox"))
  remove.mockImplementation(async (id) => {
    if (id === "n3") throw refusal("busy", "Try again in 2 minutes.")
    return { gone: id === "n0" }
  })
  click(view, "Delete 11 links")
  click(view, "Delete 11")
  await view.findByText("1 deleted, 2 still being deleted, 8 still work.")
  let answer: () => void = () => {}
  remove.mockImplementation(() => new Promise((done) => (answer = () => done({ gone: false }))))
  click(view, "Try again")
  await view.findByText("Deleting 1 of 8")
  click(view, "Stop")
  await rtl.act(async () => answer())
  await view.findByText("1 still being deleted, 7 still work.")
})

test("a deleted link does not come back when its row goes before it said so", async () => {
  const view = await show(many(11))
  const first = () => rtl.within(rows(view)[0] as HTMLElement)
  rtl.fireEvent.click(first().getByRole("button", { name: "Delete link" }))
  rtl.fireEvent.click(first().getByRole("button", { name: "Delete link" }))
  await first().findByText("Deleted, the link no longer opens")
  const field = view.getByRole("searchbox", { name: "Find a link" })
  rtl.fireEvent.change(field, { target: { value: "n7.shipstatic" } })
  rtl.fireEvent.change(field, { target: { value: "" } })
  expect(view.queryByText("Page n0")).toBeNull()
  expect(view.getByText("10 online")).toBeTruthy()
})

test("a link deleted while its row is out of sight is off the list at once", async () => {
  let answer: () => void = () => {}
  remove.mockImplementation(() => new Promise((done) => (answer = () => done({ gone: true }))))
  const view = await show(many(11))
  const first = () => rtl.within(rows(view)[0] as HTMLElement)
  rtl.fireEvent.click(first().getByRole("button", { name: "Delete link" }))
  rtl.fireEvent.click(first().getByRole("button", { name: "Delete link" }))
  click(view, "Next share page")
  await rtl.act(async () => answer())
  expect(view.getByText("10 online")).toBeTruthy()
  expect(view.queryByText("Page n0")).toBeNull()
})

test("a list of other computers read before a deletion does not bring the link back", async () => {
  let answer: () => void = () => {}
  far.mockImplementation(
    () => new Promise((done) => (answer = () => done({ links: [link("a", { far: true })] }))),
  )
  remove.mockImplementation(async () => ({ gone: true }))
  const page = { page: "bill", title: "Billing" }
  const view = await show([link("b", page), link("a", { ...page, at: NOW - DAY })])
  click(view, "Delete link")
  click(view, "All 2 links")
  await view.findByText("Deleted, the link no longer opens")
  await rtl.act(async () => answer())
  expect(view.queryByText("a.shipstatic.com")).toBeNull()
})

test("links of other computers come by their address; without them the list still stands", async () => {
  far.mockRejectedValueOnce(refusal("offline", "No answer."))
  const view = await show([link("a")])
  await view.findByText(/Links from other computers could not be read/)
  far.mockResolvedValue({
    links: [link("late-sail", { far: true, title: "", passwordKnown: undefined, at: NOW - DAY })],
  })
  click(view, "Try again")
  await view.findByText("late-sail.shipstatic.com")
  expect(rows(view)[1]?.textContent).toContain("its password is there")
  expect(view.getAllByRole("button", { name: "Copy password" })).toHaveLength(1)
})

test("a page that changed since its link was made says so", async () => {
  changed.mockResolvedValue({ changed: ["a"] })
  const view = await show([link("a"), link("b", { at: NOW - DAY })])
  await view.findByText("page changed since")
  expect(changed).toHaveBeenCalledTimes(1)
  expect(changed).toHaveBeenCalledWith(["a", "b"])
})

test("no key: what it is for, one line before saving, and a refused one leaves nothing behind", async () => {
  read.mockResolvedValue({ key: null })
  save.mockRejectedValueOnce(refusal("key", "ShipStatic does not accept this key."))
  const view = await show([])
  expect(view.getByRole("link", { name: "Get a free key" })).toBeTruthy()
  click(view, "Enter key…")
  const field = view.getByLabelText("ShipStatic key")
  expect(document.activeElement).toBe(field)
  expect(view.getByText(/Anyone using QualityLayer on this computer can manage/)).toBeTruthy()
  rtl.fireEvent.change(field, { target: { value: " ship-wrong " } })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  expect((await view.findByRole("alert")).textContent).toBe("ShipStatic does not accept this key.")
  expect(save).toHaveBeenCalledWith("ship-wrong")
  save.mockResolvedValue({ key: "••••beef" })
  click(view, "Save")
  await view.findByText("ShipStatic accepts it")
  expect(view.getByText("••••beef")).toBeTruthy()
})

test("cancelling a refused new key keeps the one there is; testing tells whether it works", async () => {
  save.mockRejectedValue(refusal("key", "ShipStatic does not accept this key."))
  const view = await show([])
  click(view, "Change…")
  rtl.fireEvent.change(view.getByLabelText("ShipStatic key"), { target: { value: "ship-x" } })
  click(view, "Save")
  await view.findByRole("alert")
  click(view, "Cancel")
  expect(view.queryByRole("alert")).toBeNull()
  expect(view.getByText("••••3a9f")).toBeTruthy()
  tryKey.mockResolvedValue({ key: "••••3a9f" })
  click(view, "Test")
  await view.findByText("ShipStatic accepts it")
})

test("removing the key says what stays online for good", async () => {
  removeKey.mockResolvedValue({ key: null })
  const view = await show([link("a", { ends: null }), link("b", { at: NOW - DAY })])
  click(view, "Remove")
  expect(
    view.getByText(
      "1 link without an end stays online and can then only be deleted at ShipStatic.",
    ),
  ).toBeTruthy()
  click(view, "Cancel")
  expect(removeKey).not.toHaveBeenCalled()
  click(view, "Remove")
  click(view, "Remove key")
  await view.findByText(/Optional. Lets you delete links/)
})

test("links that could not be read are read again", async () => {
  all.mockRejectedValueOnce(new TypeError("Failed to fetch"))
  const view = rtl.render(<SharingTab />)
  await view.findByText("Your links could not be read")
  all.mockResolvedValue({ key: true, links: [link("a")] })
  click(view, "Try again")
  await view.findByText("1 online")
})
