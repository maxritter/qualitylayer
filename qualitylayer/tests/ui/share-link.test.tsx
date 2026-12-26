// Share › Link: what leaves is said first, a password is ready, and a made link stays there to copy, open
// and keep until it ends or the page moves on.

import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { sharedIn } from "../../src/core/share/link.ts"
import type { ShareLink, ShareState } from "../../src/core/share/types.ts"
import type { ShareCardProps } from "../../src/ui/export/ShareCard.tsx"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { ShareCard } = await import("../../src/ui/export/ShareCard.tsx")
const { shareApi } = await import("../../src/ui/api-share.ts")
const { ApiError } = await import("../../src/ui/http.ts")

const ENDS = Date.UTC(2026, 11, 30, 12)
const STATE: ShareState = {
  kind: "plan",
  link: null,
  changed: false,
  round: 1,
  contents: {
    pages: ["Checkout"],
    files: 1,
    designs: ["cart.html", "invoice.html"],
    variations: 0,
    notes: 0,
    comments: 3,
  },
}
const LINK: ShareLink = {
  url: "https://quiet-harbour-1a2b3c4.shipstatic.com/",
  at: 1,
  ends: ENDS,
  password: "harbour-moon",
  claim: "https://my.shipstatic.com/claim/abc",
}

const state = spyOn(shareApi, "state")
const link = spyOn(shareApi, "link")
const file = spyOn(shareApi, "file")
const saved = spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
const copied: string[] = []
beforeEach(() => {
  copied.length = 0
  state.mockReset().mockResolvedValue(STATE)
  link.mockReset().mockImplementation(async (_place, { password }) => {
    const { password: _suggested, ...open } = LINK
    return { ...STATE, link: { ...open, ...(password ? { password } : {}) } }
  })
  file.mockReset()
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void copied.push(text) },
  })
})
afterEach(() => rtl.cleanup())
afterAll(() => {
  for (const spy of [state, link, file, saved]) spy.mockRestore()
  unmountDom(rtl)
})

const PLACE = { task: "one~shop", step: "plan" }

async function card(props: Partial<ShareCardProps> = {}) {
  const view = rtl.render(
    <ShareCard
      title="Checkout"
      kind="plan"
      write={async () => ({ name: "x.html", type: "text/html", base64: "" })}
      prepare={async () => ({ format: "html", title: "Checkout", name: "checkout", pages: [] })}
      place={PLACE}
      {...props}
    />,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Share" }))
  await view.findByTestId("share-card")
  return view
}

const create = (view: Awaited<ReturnType<typeof card>>) =>
  view.findByRole("button", { name: "Create link" })

test("a link starts with a password, says what it holds and where it is kept", async () => {
  const view = await card()
  expect((await view.findByTestId("share-holds")).textContent).toBe(
    "The Plan page, its text and 2 designs",
  )
  expect(view.getByText("Stored at ShipStatic for about 3 days")).toBeTruthy()
  const locked = view.getByRole("radio", { name: "With password" })
  expect(locked.getAttribute("aria-checked")).toBe("true")
  const password = view.getByRole("textbox", { name: "Password" }) as HTMLInputElement
  const suggested = password.value
  expect(suggested.length).toBeGreaterThanOrEqual(8)
  rtl.fireEvent.click(view.getByRole("button", { name: "New password" }))
  expect(password.value).not.toBe(suggested)
  expect(
    (view.getByRole("checkbox", { name: "3 open comments" }) as HTMLInputElement).checked,
  ).toBe(true)
  rtl.fireEvent.click(await create(view))
  await view.findByText("Link ready, with password")
  expect(link).toHaveBeenCalledWith(PLACE, { comments: true, password: password.value })
})

test("anyone with the link, without the comments", async () => {
  const view = await card()
  rtl.fireEvent.click(await view.findByRole("checkbox", { name: "3 open comments" }))
  rtl.fireEvent.click(view.getByRole("radio", { name: "Anyone with the link" }))
  expect(view.queryByRole("textbox", { name: "Password" })).toBeNull()
  rtl.fireEvent.click(await create(view))
  await view.findByText("Link ready")
  expect(link).toHaveBeenCalledWith(PLACE, { comments: false })
  expect(view.queryByTestId("share-password")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Copy link" }))
  await rtl.waitFor(() => expect(copied).toEqual([LINK.url]))
})

test("a password that is too short holds the link back and says how long it must be", async () => {
  const view = await card()
  const go = await create(view)
  const password = view.getByRole("textbox", { name: "Password" })
  rtl.fireEvent.change(password, { target: { value: "short" } })
  expect(view.getByText("At least 6 characters")).toBeTruthy()
  expect(password.getAttribute("aria-invalid")).toBe("true")
  expect(go.getAttribute("aria-disabled")).toBe("true")
  rtl.fireEvent.click(go)
  expect(link).not.toHaveBeenCalled()
  rtl.fireEvent.change(password, { target: { value: "long enough" } })
  expect(view.queryByText("At least 6 characters")).toBeNull()
})

test("a likely key is said before the link is made, and does not stop it", async () => {
  state.mockResolvedValue({ ...STATE, warning: "Line 12 looks like a key." })
  const view = await card()
  expect((await view.findByTestId("share-warning")).textContent).toBe("Line 12 looks like a key.")
  rtl.fireEvent.click(await create(view))
  await view.findByText("Link ready, with password")
})

test("a link that could not be made keeps every choice and is made on the next try", async () => {
  link.mockRejectedValueOnce(
    new ApiError("ShipStatic asks to wait. Try again in 12 minutes.", 429, "share_refused"),
  )
  const view = await card()
  const go = await create(view)
  const password = view.getByRole("textbox", { name: "Password" }) as HTMLInputElement
  rtl.fireEvent.change(password, { target: { value: "my own words" } })
  rtl.fireEvent.click(go)
  expect((await view.findByRole("alert")).textContent).toContain("Try again in 12 minutes")
  expect(password.value).toBe("my own words")
  rtl.fireEvent.click(go)
  await view.findByText("Link ready, with password")
  expect(link).toHaveBeenCalledTimes(2)
})

test("a page that could not be read is read again", async () => {
  state.mockRejectedValueOnce(new TypeError("Failed to fetch"))
  const view = await card()
  expect((await view.findByRole("alert")).textContent).toBe("The App did not answer. Try again.")
  expect(view.queryByRole("button", { name: "Create link" })).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Try again" }))
  await view.findByTestId("share-holds")
  expect(view.queryByRole("alert")).toBeNull()
})

test("a made link is copied with its password as Open shared reads them, opened and kept", async () => {
  state.mockResolvedValue({ ...STATE, link: LINK })
  const view = await card()
  const main = await view.findByRole("button", { name: "Copy link and password" })
  expect(view.getByTestId("share-address").textContent).toBe("quiet-harbour-1a2b3c4.shipstatic.com")
  expect(view.getByTestId("share-password").textContent).toBe("harbour-moon")
  expect(view.getByText("Ends 30 December")).toBeTruthy()
  rtl.fireEvent.click(main)
  await rtl.waitFor(() => expect(copied).toHaveLength(1))
  expect(sharedIn(copied[0] ?? "")).toMatchObject({ link: LINK.url, password: "harbour-moon" })
  rtl.fireEvent.click(view.getByRole("button", { name: "Copy address" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Copy password" }))
  await rtl.waitFor(() => expect(copied.slice(1)).toEqual([LINK.url, "harbour-moon"]))
  expect(view.getByRole("link", { name: "Open the page" }).getAttribute("href")).toBe(LINK.url)
  const keep = view.getByRole("link", { name: "Keep on ShipStatic" })
  expect(keep.getAttribute("href")).toBe(LINK.claim as string)
  expect(keep.getAttribute("rel")).toBe("noopener noreferrer")
})

test("a page that changed since offers a new link and keeps the one that is there", async () => {
  state.mockResolvedValue({ ...STATE, link: LINK, changed: true })
  const view = await card()
  await view.findByText("This link shows an older version")
  expect(view.getByTestId("share-address")).toBeTruthy()
  const words = view.getAllByRole("button").map((button) => button.textContent)
  expect(words.slice(-2)).toEqual(["New link", "Copy old link and password"])
  rtl.fireEvent.click(view.getByRole("button", { name: "New link" }))
  rtl.fireEvent.click(await view.findByRole("button", { name: "Cancel" }))
  expect(await view.findByTestId("share-address")).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "New link" }))
  rtl.fireEvent.click(await create(view))
  await view.findByText("Link ready, with password")
  expect(link).toHaveBeenCalledTimes(1)
})

test("what a link could not carry is said beside it", async () => {
  state.mockResolvedValue({ ...STATE, link: LINK, note: "One picture was left out." })
  const view = await card()
  expect(await view.findByText("One picture was left out.")).toBeTruthy()
})

test("the open comments that came with a page can be read in its card", async () => {
  const comments = [{ remark: "Show it on the reminder too?", section: "Totals" }]
  state.mockResolvedValue({ ...STATE, received: { at: 1, comments } })
  const view = await card()
  const came = await view.findByText("1 received comment · not included")
  const go = view.getByRole("button", { name: "Create link" })
  expect(came.compareDocumentPosition(go)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  rtl.fireEvent.click(came)
  expect(view.getByText("Totals")).toBeTruthy()
  expect(view.getByText("Show it on the reminder too?")).toBeTruthy()
})

test("the link is still made when the card closes, and is there when it opens again", async () => {
  let finish: () => void = () => {}
  link.mockImplementation(
    () =>
      new Promise((done) => {
        finish = () => done({ ...STATE, link: LINK })
      }),
  )
  const view = await card()
  rtl.fireEvent.click(await create(view))
  expect(await view.findByRole("button", { name: "Creating the link…" })).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Close share" }))
  state.mockResolvedValue({ ...STATE, link: LINK })
  await rtl.act(async () => finish())
  rtl.fireEvent.click(view.getByRole("button", { name: "Share" }))
  expect(await view.findByTestId("share-address")).toBeTruthy()
  expect(link).toHaveBeenCalledTimes(1)
})

test("a page without a place of its own leaves as a file only", async () => {
  const view = await card({ place: undefined })
  expect(await view.findByRole("button", { name: "Export HTML" })).toBeTruthy()
  expect(view.queryByRole("radio", { name: "Link" })).toBeNull()
  expect(state).not.toHaveBeenCalled()
})

test("the whole page as HTML is the file that opens again; a part or a PDF is today's export", async () => {
  const write = mock(async () => ({ name: "part.html", type: "text/html", base64: "" }))
  file.mockResolvedValue({ name: "checkout.html", type: "text/html", base64: btoa("<p>x</p>") })
  const view = await card({ write })
  await view.findByTestId("share-holds")
  rtl.fireEvent.click(view.getByRole("radio", { name: "File" }))
  rtl.fireEvent.click(await view.findByRole("checkbox", { name: "3 open comments" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Export HTML" }))
  await view.findByText("Download started")
  expect(file.mock.calls[0]?.slice(0, 2)).toEqual([PLACE, false])
  expect(write).not.toHaveBeenCalled()
  const again = view.getByRole("button", { name: "Export again" })
  await rtl.waitFor(() => expect(document.activeElement).toBe(again))
  rtl.fireEvent.click(again)
  expect(document.activeElement?.textContent).toBe("Export HTML")
  rtl.fireEvent.click(view.getByRole("radio", { name: "PDF Document" }))
  expect(view.queryByRole("checkbox", { name: "3 open comments" })).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Export PDF" }))
  await rtl.waitFor(() => expect(write).toHaveBeenCalledTimes(1))
  rtl.cleanup()
  const part = await card({ write, partial: true })
  await part.findByTestId("share-holds")
  rtl.fireEvent.click(part.getByRole("radio", { name: "File" }))
  rtl.fireEvent.click(await part.findByRole("button", { name: "Export HTML" }))
  await rtl.waitFor(() => expect(write).toHaveBeenCalledTimes(2))
  expect(file).toHaveBeenCalledTimes(1)
})

test("the file is saved under the name the card shows", async () => {
  file.mockResolvedValue({ name: "add-a-flag.html", type: "text/html", base64: btoa("<p>x</p>") })
  const view = await card({ title: "Add a flag · Plan", kind: "plan", write: undefined })
  await view.findByTestId("share-holds")
  rtl.fireEvent.click(view.getByRole("radio", { name: "File" }))
  await view.findByTitle("add-a-flag-plan.html")
  rtl.fireEvent.click(view.getByRole("button", { name: "Export HTML" }))
  await view.findByText("Download started")
  expect(saved.mock.contexts.at(-1)).toMatchObject({ download: "add-a-flag-plan.html" })
  expect(view.getByTitle("add-a-flag-plan.html")).toBeTruthy()
})

test("while a newer version waits, the link says it takes that one", async () => {
  const view = await card({ held: true, partial: true })
  expect((await view.findByTestId("share-held")).textContent).toContain(
    "The newer version goes out",
  )
})
