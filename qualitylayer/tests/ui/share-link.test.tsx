// Share › Link: what leaves is said first, a password is ready, and a made link stays there to copy, open
// and keep until it ends or the page moves on.

import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { sharedIn } from "../../src/core/share/link.ts"
import type { SharedLink, ShareLink, ShareState } from "../../src/core/share/types.ts"
import type { ShareCardProps } from "../../src/ui/export/ShareCard.tsx"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { ShareCard } = await import("../../src/ui/export/ShareCard.tsx")
const { shareApi, shareLinksApi } = await import("../../src/ui/api-share.ts")
const { ApiError } = await import("../../src/ui/http.ts")

const ENDS = Date.UTC(2026, 11, 30, 12)
const COMMENTS = [
  { remark: "Say what it costs.", section: "Totals", quote: "bill the extra" },
  { remark: "And Finance?" },
  { remark: "On a Sunday?" },
]
const STATE: ShareState = {
  kind: "plan",
  link: null,
  key: false,
  earlier: 0,
  comments: COMMENTS,
  commentsMark: "three",
  staleComments: 0,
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
const check = spyOn(shareApi, "check")
const remove = spyOn(shareLinksApi, "remove")
const all = spyOn(shareLinksApi, "all")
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
  check.mockReset().mockResolvedValue({})
  remove.mockReset().mockResolvedValue({ gone: true })
  all.mockReset().mockResolvedValue({ key: true, links: [] })
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void copied.push(text) },
  })
})
afterEach(() => rtl.cleanup())
afterAll(() => {
  for (const spy of [state, link, file, check, remove, all, saved]) spy.mockRestore()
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

/** An answer that comes when the test says so. */
function later<T>() {
  let answer: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => (answer = done))
  return { promise, answer: (value: T) => rtl.act(async () => answer(value)) }
}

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
    (view.getByRole("checkbox", { name: /Include 3 open comments/ }) as HTMLInputElement).checked,
  ).toBe(true)
  rtl.fireEvent.click(await create(view))
  await view.findByText("Link ready, with password")
  expect(link).toHaveBeenCalledWith(PLACE, {
    ...{ comments: true, commentsMark: "three", password: password.value },
  })
})

test("anyone with the link, without the comments", async () => {
  const view = await card()
  rtl.fireEvent.click(await view.findByRole("checkbox", { name: /Include 3 open comments/ }))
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

const FOUND = { what: "a GitHub token", where: "in a comment on “Totals”" }
const stopped = (confirm: string, ...found: object[]) =>
  new ApiError("This page seems to contain a key.", 422, "share_refused", undefined, {
    reason: "secret",
    ...{ found: [FOUND, ...found], confirm },
  })

test("a key stops the link until the person goes back or says to share it anyway", async () => {
  link
    .mockRejectedValueOnce(stopped("one"))
    .mockRejectedValueOnce(stopped("two", { what: "a key", where: "in cart.html" }))
  const view = await card()
  await view.findByTestId("share-holds")
  rtl.fireEvent.click(await create(view))
  const asked = await view.findByTestId("share-key-found")
  expect(rtl.within(asked).getByRole("alert").textContent).toBe(
    "This page seems to contain a key, in a comment on “Totals”. Nothing was shared yet.",
  )
  const back = view.getByRole("button", { name: "Go back" })
  expect(document.activeElement).toBe(back)
  rtl.fireEvent.click(back)
  expect(document.activeElement?.textContent).toBe("Create link")
  expect(link.mock.calls[0]?.[1].confirm).toBeUndefined()
  rtl.fireEvent.click(await create(view))
  await view.findByText(/in a comment on “Totals” and in cart.html/)
  rtl.fireEvent.click(view.getByRole("button", { name: "Share anyway" }))
  await view.findByText("Link ready, with password")
  expect(link.mock.calls[2]?.[1].confirm).toBe("two")
})

test("a key stops the file too, and it is saved only when the person says so", async () => {
  file.mockRejectedValueOnce(stopped("one"))
  file.mockResolvedValue({ name: "checkout.html", type: "text/html", base64: btoa("<p>x</p>") })
  const view = await card({ write: async () => ({ name: "x", type: "text/html", base64: "" }) })
  await view.findByTestId("share-holds")
  rtl.fireEvent.click(view.getByRole("radio", { name: "File" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Export HTML" }))
  await view.findByText(/in a comment on “Totals”/)
  expect(document.activeElement?.textContent).toBe("Go back")
  expect(view.queryByText("Download started")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Save anyway" }))
  await view.findByText("Download started")
  expect(file.mock.calls.map(([, asked]) => asked.confirm)).toEqual([undefined, "one"])
})

test("every other file is looked at before it is written, with exactly what goes into it", async () => {
  const write = mock(async () => ({ name: "x.pdf", type: "application/pdf", base64: "" }))
  const pages = [{ title: "Checkout", html: "<p>ghp_1</p>", width: 800 }]
  const prepare = async () => ({
    ...{ format: "pdf" as const, title: "Checkout", name: "checkout" },
    ...{ pages, markdown: "# Checkout" },
  })
  for (const [props, format] of [
    [{ place: PLACE }, "PDF Document"],
    [{ place: PLACE, partial: true }, "HTML Opens offline"],
    [{ place: undefined }, "Markdown With pictures"],
  ] as const) {
    check.mockRejectedValueOnce(
      new ApiError("A key.", 422, "share_refused", undefined, {
        ...{ reason: "secret", confirm: "one" },
        found: ["in the page", "in its text"].map((where) => ({ what: "a key", where })),
      }),
    )
    const view = await card({ write, prepare, ...(props as object) })
    const side = view.queryByRole("radio", { name: "File" })
    if (side) rtl.fireEvent.click(side)
    rtl.fireEvent.click(view.getByRole("radio", { name: format }))
    rtl.fireEvent.click(view.getByRole("button", { name: /^Export / }))
    await view.findByText("This page seems to contain a key. Nothing was saved yet.")
    expect(write).not.toHaveBeenCalled()
    rtl.fireEvent.click(view.getByRole("button", { name: "Save anyway" }))
    await view.findByText("Download started")
    expect(check.mock.lastCall?.[0]).toMatchObject({ pages, markdown: "# Checkout" })
    expect(check.mock.lastCall?.[1]).toBe("one")
    expect(write).toHaveBeenCalledTimes(1)
    write.mockClear()
    rtl.cleanup()
  }
})

const HTML = { name: "checkout.html", type: "text/html", base64: btoa("<p>x</p>") }

test("nothing leaves before the person can see what goes along", async () => {
  file.mockResolvedValue(HTML)
  const reading = later<ShareState>()
  state.mockReturnValueOnce(reading.promise)
  const view = await card({ write: async () => HTML })
  rtl.fireEvent.click(await create(view))
  rtl.fireEvent.click(view.getByRole("radio", { name: "File" }))
  const go = view.getByRole("button", { name: "Export HTML" })
  expect(go.getAttribute("aria-disabled")).toBe("true")
  expect(view.getByText("Reading the page…")).toBeTruthy()
  rtl.fireEvent.click(go)
  await rtl.act(async () => {})
  expect([link.mock.calls.length, file.mock.calls.length]).toEqual([0, 0])
  await reading.answer(STATE)
  expect(view.getByText("See what goes along")).toBeTruthy()
  rtl.fireEvent.click(go)
  await view.findByText("Download started")
})

test("after a failed look the person tries again or goes on without comments, for a file", async () => {
  file.mockResolvedValue(HTML)
  state.mockRejectedValueOnce(new TypeError("Failed to fetch"))
  const view = await card({ write: async () => HTML })
  await view.findByRole("alert")
  rtl.fireEvent.click(view.getByRole("radio", { name: "File" }))
  expect(view.getByText(/Your open comments could not be shown/)).toBeTruthy()
  expect(view.queryByRole("button", { name: "Export HTML" })).toBeNull()
  rtl.fireEvent.click(view.getByRole("radio", { name: "PDF Document" }))
  expect(view.getByRole("button", { name: "Export PDF" })).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("radio", { name: "HTML Opens offline" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Go on without comments" }))
  expect(view.getByText("Your open comments stay here")).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Export HTML" }))
  await view.findByText("Download started")
  expect(file.mock.calls[0]?.[1].comments).toBe(false)
})

test("a second look that fails does not pass the first one off as what goes along now", async () => {
  const view = await card()
  await view.findByText("See what goes along")
  rtl.fireEvent.click(view.getByRole("button", { name: "Close share" }))
  await rtl.waitFor(() => expect(view.queryByTestId("share-card")).toBeNull())
  state.mockRejectedValueOnce(new TypeError("Failed to fetch"))
  rtl.fireEvent.click(view.getByRole("button", { name: "Share" }))
  await view.findByText(/Your open comments could not be shown/)
  expect(view.queryByText("See what goes along")).toBeNull()
  expect(view.queryByRole("button", { name: "Create link" })).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Go on without comments" }))
  rtl.fireEvent.click(await create(view))
  await view.findByText("Link ready, with password")
  expect(link.mock.calls[0]?.[1].comments).toBe(false)
})

test("an earlier link is not called ready before the page was looked at again", async () => {
  state.mockResolvedValue({ ...KEYED, link: OWN })
  const view = await card()
  await view.findByText("Link ready, with password")
  rtl.fireEvent.click(view.getByRole("button", { name: "Close share" }))
  await rtl.waitFor(() => expect(view.queryByTestId("share-card")).toBeNull())
  const reading = later<ShareState>()
  state.mockReturnValueOnce(reading.promise)
  rtl.fireEvent.click(view.getByRole("button", { name: "Share" }))
  await view.findByText("Checking whether the page changed…")
  expect(view.queryByText(/Link ready/)).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Copy link and password" }))
  await rtl.waitFor(() => expect(copied).toHaveLength(1))
  await reading.answer({ ...KEYED, link: OWN, changed: true })
  expect(view.getByText("This link shows an older version")).toBeTruthy()

  rtl.fireEvent.click(view.getByRole("button", { name: "Close share" }))
  await rtl.waitFor(() => expect(view.queryByTestId("share-card")).toBeNull())
  state.mockRejectedValueOnce(new TypeError("Failed to fetch"))
  rtl.fireEvent.click(view.getByRole("button", { name: "Share" }))
  await view.findByText("Could not check whether the page changed")
  expect(view.queryByText(/Link ready|older version|did not answer/)).toBeNull()
  expect(view.getByRole("button", { name: "Copy link and password" })).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Try again" }))
  await view.findByText("Link ready, with password")
  expect(view.getByTestId("share-card").contains(document.activeElement)).toBe(true)
})

test("what the page does not take along is named, for a link and for its file", async () => {
  state.mockResolvedValue({ ...STATE, omitted: ["CLAUDE.md", "docs/AGENTS.md"] })
  const view = await card()
  const words = "Not included: CLAUDE.md and docs/AGENTS.md"
  expect((await view.findByTestId("share-omitted")).textContent).toBe(words)
  rtl.fireEvent.click(view.getByRole("radio", { name: "File" }))
  expect(view.getByTestId("share-omitted").textContent).toBe(words)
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
  const main = words.indexOf("New link")
  expect(words.slice(main, main + 2)).toEqual(["New link", "Copy old link and password"])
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

const KEYED = { ...STATE, key: true }
const OWN: ShareLink = {
  url: LINK.url,
  at: 1,
  ends: null,
  deletable: true,
  password: "harbour-moon",
}

test("without a key the card says how to get to delete, and leads to the setting", async () => {
  const view = await card()
  expect(view.queryByRole("radiogroup", { name: "How long the link works" })).toBeNull()
  rtl.fireEvent.click(await view.findByRole("button", { name: "add a free ShipStatic key" }))
  expect(window.location.hash).toBe("#/settings/sharing")
})

test("with a key the person chooses how long it works; open for good is said and not kept", async () => {
  state.mockResolvedValue(KEYED)
  const view = await card()
  const radio = (name: string) => view.getByRole("radio", { name })
  await view.findByRole("radiogroup", { name: "How long the link works" })
  expect(radio("7 days").getAttribute("aria-checked")).toBe("true")
  rtl.fireEvent.click(radio("No end"))
  expect(view.getByTestId("share-ends").textContent).toContain("Works until you delete it")
  rtl.fireEvent.click(radio("Anyone with the link"))
  expect(view.getByTestId("share-ends").textContent).toBe(
    "Anyone with the link can read this until you delete it",
  )
  const { password: _suggested, ...open } = OWN
  link.mockResolvedValue({ ...KEYED, link: open })
  rtl.fireEvent.click(view.getByRole("button", { name: "Create link" }))
  await view.findByText("Link ready")
  expect(link).toHaveBeenCalledWith(PLACE, { comments: true, commentsMark: "three", days: null })
  rtl.fireEvent.click(view.getByRole("button", { name: "New link" }))
  link.mockResolvedValue({ ...KEYED, link: OWN })
  rtl.fireEvent.click(await create(view))
  await view.findByText("Link ready, with password")
  expect(link.mock.calls[1]?.[1]).toMatchObject({ days: 7, password: expect.any(String) })
})

test("the fold shows what goes along, and what is about removed text stays here", async () => {
  state.mockResolvedValue({ ...STATE, staleComments: 1 })
  const view = await card()
  rtl.fireEvent.click(await view.findByText("See what goes along"))
  expect(view.getByText("Totals · “bill the extra”")).toBeTruthy()
  expect(view.getByText("Say what it costs.")).toBeTruthy()
  expect(view.getByTestId("share-stale").textContent).toBe(
    "1 comment is about removed text and stays here",
  )
  rtl.fireEvent.click(view.getByRole("checkbox", { name: /Include 3 open comments/ }))
  expect(view.getByText("They stay here")).toBeTruthy()
  expect(view.queryByText("See what goes along")).toBeNull()
})

test("a link is deleted after one question, and only then said to be gone", async () => {
  state.mockResolvedValue({ ...KEYED, link: OWN })
  const view = await card()
  rtl.fireEvent.click(await view.findByRole("button", { name: "Delete link" }))
  expect(
    view.getByText("This link will stop working. Other links and downloaded copies stay."),
  ).toBeTruthy()
  const keep = view.getByRole("button", { name: "Keep it" })
  expect(document.activeElement).toBe(keep)
  rtl.fireEvent.click(keep)
  expect(remove).not.toHaveBeenCalled()
  rtl.fireEvent.click(view.getByRole("button", { name: "Delete link" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Delete link" }))
  await view.findByText("Deleted, the link no longer opens")
  expect(remove.mock.calls).toEqual([["quiet-harbour-1a2b3c4"]])
  expect(view.getByRole("button", { name: "Create link" })).toBeTruthy()
})

test("a refused deletion keeps the link and says why; a wrong key leads to the setting", async () => {
  state.mockResolvedValue({ ...KEYED, link: OWN })
  const why = "ShipStatic does not accept your key."
  remove.mockRejectedValue(new ApiError(why, 422, "share_refused", undefined, { reason: "key" }))
  const view = await card()
  rtl.fireEvent.click(await view.findByRole("button", { name: "Delete link" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Delete link" }))
  expect((await view.findByRole("alert")).textContent).toContain(why)
  expect(view.getByTestId("share-address")).toBeTruthy()
  expect(view.getByRole("button", { name: "Check the key" })).toBeTruthy()
})

test("a deletion that takes longer is not called finished", async () => {
  state.mockResolvedValue({ ...KEYED, link: OWN })
  remove.mockResolvedValue({ gone: false })
  const view = await card()
  rtl.fireEvent.click(await view.findByRole("button", { name: "Delete link" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Delete link" }))
  const going = await view.findByTestId("share-going")
  expect(going.textContent).toBe(
    "quiet-harbour-1a2b3c4.shipstatic.comDeleting. It may still open for a few minutes",
  )
  expect(view.queryByText("Deleted, the link no longer opens")).toBeNull()
  // A new link is made beside it, and it stays in sight there too.
  link.mockResolvedValue({ ...KEYED, link: { ...OWN, url: "https://new-1.shipstatic.com/" } })
  rtl.fireEvent.click(await create(view))
  await view.findByText("new-1.shipstatic.com")
  expect(view.getByTestId("share-going").textContent).toContain("quiet-harbour-1a2b3c4")
})

test("a link being deleted is still there when the card opens again, and goes once it is closed", async () => {
  state.mockResolvedValue({ ...KEYED, deleting: ["old-1", "old-2"] })
  remove.mockImplementation(async (id) => ({ gone: id === "old-1" }))
  const view = await card()
  await view.findByText("old-1.shipstatic.com")
  await rtl.waitFor(() => expect(view.queryByText("old-1.shipstatic.com")).toBeNull(), {
    timeout: 4000,
  })
  expect(view.getByText("old-2.shipstatic.com")).toBeTruthy()
  expect(remove).toHaveBeenCalledWith("old-1", { several: true })
})

test("comments that changed since they were shown stop a link and a file, and are shown anew", async () => {
  file.mockResolvedValue(HTML)
  const other = new ApiError("Other comments.", 422, "share_refused", undefined, {
    reason: "comments_changed",
  })
  const now = [...COMMENTS, { remark: "Added in another window." }]
  link.mockRejectedValueOnce(other)
  state.mockResolvedValueOnce(STATE)
  state.mockResolvedValue({ ...STATE, comments: now, commentsMark: "four" })
  const view = await card({ write: async () => HTML })
  await view.findByTestId("share-holds")
  rtl.fireEvent.click(await create(view))
  await view.findByText("Added in another window.")
  const words = "Your comments changed. Look again before you share."
  expect(view.getByRole("alert").textContent).toBe(words)
  expect(view.getByText("Added in another window.").closest("details")?.open).toBe(true)
  expect(link.mock.calls[0]?.[1].commentsMark).toBe("three")
  rtl.fireEvent.click(view.getByRole("radio", { name: "File" }))
  file.mockRejectedValueOnce(other)
  rtl.fireEvent.click(view.getByRole("button", { name: "Export HTML" }))
  await rtl.waitFor(() => expect(state).toHaveBeenCalledTimes(3))
  await view.findByText(words)
  expect(view.queryByText("Other comments.")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Export HTML" }))
  await view.findByText("Download started")
  expect(view.queryByText(words)).toBeNull()
  expect(file.mock.lastCall?.[1].commentsMark).toBe("four")
})

test("with earlier links the question is only the newest or all of them", async () => {
  state.mockResolvedValue({ ...KEYED, link: OWN, earlier: 2 })
  const row = { page: "p", deletable: true }
  const links = [
    { ...row, id: "quiet-harbour-1a2b3c4" },
    { ...row, id: "older-1" },
    { ...row, id: "older-2" },
    { ...row, id: "other", page: "q" },
  ] as SharedLink[]
  all.mockResolvedValue({ key: true, links })
  const view = await card()
  await view.findByText("2 earlier links still work")
  rtl.fireEvent.click(view.getByRole("button", { name: "Delete link" }))
  const every = await view.findByRole("button", { name: "All 3 links" })
  expect(view.getByRole("button", { name: "Only the newest" })).toBeTruthy()
  rtl.fireEvent.click(every)
  await view.findByText("Deleted, the link no longer opens")
  expect(remove.mock.calls.flat()).toEqual(["older-1", "older-2", "quiet-harbour-1a2b3c4"])
})

const ROWS = [
  { page: "p", deletable: true, id: "quiet-harbour-1a2b3c4" },
  { page: "p", deletable: true, id: "older-1" },
] as SharedLink[]

test("deleting waits until the earlier links are known", async () => {
  state.mockResolvedValue({ ...KEYED, link: OWN, earlier: 1 })
  const list = later<{ key: boolean; links: SharedLink[] }>()
  all.mockReturnValue(list.promise)
  const view = await card()
  rtl.fireEvent.click(await view.findByRole("button", { name: "Delete link" }))
  expect(view.getByText("Looking for earlier links…")).toBeTruthy()
  const quick = view.getByRole("button", { name: "Delete link" })
  expect(quick.getAttribute("aria-disabled")).toBe("true")
  rtl.fireEvent.click(quick)
  expect(remove).not.toHaveBeenCalled()
  await list.answer({ key: true, links: ROWS })
  rtl.fireEvent.click(view.getByRole("button", { name: "Only the newest" }))
  await view.findByText("Deleted, the link no longer opens")
  expect(remove.mock.calls.flat()).toEqual(["quiet-harbour-1a2b3c4"])
})

test("earlier links that cannot be read are said, and only this one is offered by its name", async () => {
  state.mockResolvedValue({ ...KEYED, link: OWN, earlier: 1 })
  all.mockRejectedValue(new TypeError("Failed to fetch"))
  const view = await card()
  rtl.fireEvent.click(await view.findByRole("button", { name: "Delete link" }))
  await view.findByText(
    "The earlier links could not be read. This deletes only quiet-harbour-1a2b3c4.shipstatic.com.",
  )
  expect(view.queryByRole("button", { name: /^All \d/ })).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Delete only this link" }))
  await view.findByText("Deleted, the link no longer opens")
  expect(remove.mock.calls.flat()).toEqual(["quiet-harbour-1a2b3c4"])
})

test("earlier links of an older look are forgotten once there are none", async () => {
  state.mockResolvedValue({ ...KEYED, link: OWN, earlier: 1 })
  all.mockResolvedValue({ key: true, links: ROWS })
  const view = await card()
  rtl.fireEvent.click(await view.findByRole("button", { name: "Delete link" }))
  await view.findByRole("button", { name: "All 2 links" })
  rtl.fireEvent.click(view.getByRole("button", { name: "Keep it" }))
  // The next link of the same page comes when the earlier one has ended.
  link.mockResolvedValue({ ...KEYED, link: OWN, earlier: 0 })
  rtl.fireEvent.click(view.getByRole("button", { name: "New link" }))
  rtl.fireEvent.click(await create(view))
  rtl.fireEvent.click(await view.findByRole("button", { name: "Delete link" }))
  expect(view.queryByRole("button", { name: /^All \d/ })).toBeNull()
  expect(view.getByRole("button", { name: "Delete link" })).toBeTruthy()
})

test("the old link goes with the new one when asked, and a failure is told, not hidden", async () => {
  state.mockResolvedValue({ ...KEYED, link: OWN })
  link.mockResolvedValue({
    ...KEYED,
    link: { ...OWN, url: "https://new-1.shipstatic.com/" },
    earlier: 1,
  })
  remove.mockRejectedValueOnce(new ApiError("ShipStatic did not answer.", 422, "share_refused"))
  const view = await card()
  rtl.fireEvent.click(await view.findByRole("button", { name: "New link" }))
  rtl.fireEvent.click(await view.findByRole("checkbox", { name: /Delete the old link/ }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Create link" }))
  await view.findByText(/the old one was not deleted. ShipStatic did not answer./)
  expect(view.getByText("1 earlier link still works")).toBeTruthy()
  expect(remove).toHaveBeenCalledWith("quiet-harbour-1a2b3c4")
})

test("an old link still being deleted is said beside the new one, with what else there is to know", async () => {
  state.mockResolvedValue({ ...KEYED, link: OWN })
  const made = { ...OWN, url: "https://new-1.shipstatic.com/" }
  link.mockResolvedValue({ ...KEYED, link: made, earlier: 1, note: "A picture was left out." })
  remove.mockResolvedValue({ gone: false })
  const view = await card()
  rtl.fireEvent.click(await view.findByRole("button", { name: "New link" }))
  rtl.fireEvent.click(await view.findByRole("checkbox", { name: /Delete the old link/ }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Create link" }))
  expect((await view.findByTestId("share-going")).textContent).toContain("quiet-harbour-1a2b3c4")
  expect(view.getByText("A picture was left out.")).toBeTruthy()
  expect(view.queryByText("1 earlier link still works")).toBeNull()
})

test("a link made without a key says that it only ends by itself", async () => {
  state.mockResolvedValue({ ...KEYED, link: LINK })
  const view = await card()
  await view.findByText("It can’t be deleted sooner.")
  expect(view.queryByRole("button", { name: "Delete link" })).toBeNull()
  expect(view.getByRole("link", { name: "Keep on ShipStatic" })).toBeTruthy()
})

test("a file says that it has no password", async () => {
  const view = await card()
  await view.findByTestId("share-holds")
  rtl.fireEvent.click(view.getByRole("radio", { name: "File" }))
  expect(await view.findByText("A file has no password")).toBeTruthy()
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
  rtl.fireEvent.click(await view.findByRole("checkbox", { name: /Include 3 open comments/ }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Export HTML" }))
  await view.findByText("Download started")
  expect(file.mock.calls[0]?.slice(0, 2)).toEqual([PLACE, { comments: false }])
  expect(write).not.toHaveBeenCalled()
  const again = view.getByRole("button", { name: "Export again" })
  await rtl.waitFor(() => expect(document.activeElement).toBe(again))
  rtl.fireEvent.click(again)
  expect(document.activeElement?.textContent).toBe("Export HTML")
  rtl.fireEvent.click(view.getByRole("radio", { name: "PDF Document" }))
  expect(view.queryByRole("checkbox", { name: /Include 3 open comments/ })).toBeNull()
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

test("the bar above a page can say until when it is shared, and open the card", async () => {
  const { useLiveLink } = await import("../../src/ui/export/use-live-link.ts")
  const { linksChanged } = await import("../../src/ui/export/share-record.ts")
  const live = spyOn(shareApi, "received").mockResolvedValue({
    received: null,
    live: { ends: ENDS },
  })
  const openRef: { current: (() => void) | null } = { current: null }
  function Bar() {
    const said = useLiveLink(PLACE)
    return (
      <>
        <p>{said?.words ?? "not shared"}</p>
        <ShareCard
          title="Checkout"
          kind="plan"
          place={PLACE}
          openRef={openRef}
          prepare={async () => ({ format: "html", title: "Checkout", name: "checkout", pages: [] })}
        />
      </>
    )
  }
  const view = rtl.render(<Bar />)
  await view.findByText("Shared until 30 December")
  await rtl.act(async () => openRef.current?.())
  expect(await view.findByTestId("share-card")).toBeTruthy()
  live.mockResolvedValue({ received: null, live: null })
  await rtl.act(async () => linksChanged())
  await view.findByText("not shared")
  live.mockRestore()
})
