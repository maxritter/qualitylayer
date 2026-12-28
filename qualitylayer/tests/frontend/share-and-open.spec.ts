// Share and Open shared in the source demo: every state of the card and the dialog stands inside the
// window at every desktop width, can be used from the keyboard, and carries long names and addresses.

import type { Locator, Page } from "@playwright/test"
import type { ShareState } from "../../src/core/share/types.ts"
import { inAppTheme } from "../../src/ui/open-shared/shared-look.ts"
import { accessible, expect, test } from "./fixtures.ts"

const TASK = "#/task/platform~demo"
const PLAN = `/app-demo/?moment=plan-approve&story&run=plan-ready${TASK}`
const RESULT = `/app-demo/?moment=verify&story&run=plan-ready${TASK}`
const CHECKOUT = "/app-demo/#/artifact/pay/.qualitylayer%2Fartifacts%2Fcheckout%2Findex.html"
const LINK = "https://quiet-harbour-1a2b3c4.shipstatic.com"
const LONG =
  "Usage-based billing for every customer, their invoices, reminders and credit notes".repeat(2)

const STATE: ShareState = {
  ...{ kind: "plan", link: null, changed: false, round: 1, key: false, earlier: 0 },
  comments: Array.from({ length: 12 }, (_, at) => ({ remark: `Remark ${at + 1}: ${LONG}` })),
  commentsMark: "twelve",
  staleComments: 2,
  contents: {
    ...{ pages: ["Plan"], files: 1, designs: ["a.html", "b.html"] },
    ...{ variations: 0, notes: 0, comments: 12 },
  },
}

/** The next answers of the demo's share and preview, as a server would give them. */
async function answers(page: Page, path: string, ...bodies: { status?: number; body: unknown }[]) {
  await page.evaluate(
    ([part, queue]) => {
      const before = window.fetch
      const left = [...queue]
      const answered = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input)
        const next = url.includes(part) ? left.shift() : undefined
        if (next === undefined) return before(input, init)
        return new Response(JSON.stringify(next.body), { status: next.status ?? 200 })
      }
      window.fetch = Object.assign(answered, before)
    },
    [path, bodies] as const,
  )
}

const refusal = (reason: string, message: string) => ({
  status: 422,
  body: { ok: false, error: { code: "share_refused", reason, message } },
})

/** Nothing leaves the window or its own box. */
async function fits(page: Page, box: Locator) {
  await expect(box).toBeVisible()
  const at = await box.evaluate((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect()
    const wide = [...el.querySelectorAll<HTMLElement>("*")].filter((part) => {
      const own = part.getBoundingClientRect()
      return own.width > 0 && !part.closest(".sr-only, [hidden]") && own.right > right + 1
    })
    return { left, right, top, bottom, wide: wide.map((part) => part.outerHTML.slice(0, 90)) }
  })
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 }
  expect(at.wide).toEqual([])
  expect(at.left).toBeGreaterThanOrEqual(0)
  expect(at.top).toBeGreaterThanOrEqual(0)
  expect(at.right).toBeLessThanOrEqual(width)
  expect(at.bottom).toBeLessThanOrEqual(height)
}

async function openShare(page: Page, address = PLAN) {
  await page.goto(address)
  await page.getByTestId("share-trigger").click()
  const card = page.getByTestId("share-card")
  await expect(card.getByTestId("share-holds")).not.toContainText("Reading")
  return card
}

async function openDialog(page: Page) {
  await page.goto(`/app-demo/?width=${page.viewportSize()?.width}#/artifacts`)
  await page.getByRole("button", { name: "Open shared" }).click()
  const dialog = page.getByTestId("open-shared")
  await expect(dialog.getByRole("textbox", { name: "Link" })).toBeFocused()
  return dialog
}

for (const [what, address] of [
  ["a Plan", PLAN],
  ["a result", RESULT],
  ["an artifact", CHECKOUT],
] as const)
  test(`Share makes a link of ${what} and keeps it`, async ({ page }) => {
    const card = await openShare(page, address)
    await fits(page, card)
    await accessible(page)
    await card.getByRole("radio", { name: "Anyone with the link" }).click()
    await expect(card.getByRole("textbox", { name: "Password" })).toHaveCount(0)
    await card.getByRole("radio", { name: "With password" }).click()
    await card.getByRole("button", { name: "Create link" }).click()
    const copy = card.getByRole("button", { name: "Copy link and password" })
    await expect(copy).toBeFocused()
    await fits(page, card)
    await accessible(page)
    await page.keyboard.press("Escape")
    await expect(card).toHaveCount(0)
    await expect(page.getByTestId("share-trigger")).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(copy).toBeVisible()
  })

test("the card keeps its place from 1024 to 1920, with a long title, address and a key found", async ({
  page,
}) => {
  for (const [width, height] of [
    [1024, 720],
    [1280, 800],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.goto(PLAN.replace("?", `?width=${width}&`))
    await expect(page.getByTestId("share-trigger")).toBeVisible()
    const url = `https://${"quiet-harbour-".repeat(5)}1a2b3c4.shipstatic.com/`
    const where = `in a comment on “${"invoice-".repeat(9)}total”`
    const found = [{ what: "a key", where }]
    const error = {
      code: "share_refused",
      reason: "secret",
      message: "A key.",
      found,
      confirm: "a",
    }
    const link = { url, at: 1, ends: Date.parse("2026-10-11"), password: "x".repeat(128) }
    await answers(
      page,
      "/share/plan",
      { body: { ok: true, ...STATE, omitted: [`docs/${"x".repeat(80)}/AGENTS.md`] } },
      { status: 422, body: { ok: false, error } },
      { body: { ok: true, ...STATE, link: { ...link, claim: "https://my.shipstatic.com/c" } } },
    )
    await page.getByTestId("share-trigger").click()
    const card = page.getByTestId("share-card")
    await expect(card.getByTestId("share-omitted")).toBeVisible()
    await card.locator(".q-export-head span").evaluate((el, title) => {
      el.textContent = title
    }, LONG)
    await fits(page, card)
    await card.getByRole("button", { name: "Create link" }).click()
    await expect(card.getByRole("button", { name: "Go back" })).toBeFocused()
    await fits(page, card)
    await accessible(page)
    await card.getByRole("button", { name: "Share anyway" }).click()
    await expect(card.getByTestId("share-address")).toBeVisible()
    await fits(page, card)
  }
})

test("a refusal, a page that changed since and its new link", async ({ page }) => {
  await page.goto(PLAN)
  await expect(page.getByTestId("share-trigger")).toBeVisible()
  const link = { url: `${LINK}/`, at: 1, ends: Date.parse("2026-10-11") }
  await answers(
    page,
    "/share/plan",
    { body: { ok: true, ...STATE, link, changed: true } },
    refusal("busy", "ShipStatic asks to wait. Try again in 12 minutes."),
  )
  await page.getByTestId("share-trigger").click()
  const card = page.getByTestId("share-card")
  await expect(card.getByText("This link shows an older version")).toBeVisible()
  await expect(card.getByRole("button", { name: "Copy old link", exact: true })).toBeVisible()
  await accessible(page)
  await card.getByRole("button", { name: "New link" }).click()
  await card.getByRole("button", { name: "Create link" }).click()
  await expect(card.getByRole("alert")).toContainText("Try again in 12 minutes")
  await fits(page, card)
  await accessible(page)
  await card.getByRole("button", { name: "Cancel" }).click()
  await expect(card.getByTestId("share-address")).toHaveText("quiet-harbour-1a2b3c4.shipstatic.com")
})

test("File is the export as it was, and the card stays open from one format to the next", async ({
  page,
}) => {
  const card = await openShare(page, CHECKOUT)
  await card.getByRole("radio", { name: "File" }).click()
  await fits(page, card)
  await accessible(page)
  await card.getByRole("button", { name: "Export HTML" }).click()
  const again = card.getByRole("button", { name: "Export again" })
  await expect(again).toBeFocused()
  await card.getByText("PDF", { exact: true }).click()
  await expect(card.getByRole("button", { name: "Export PDF" })).toBeVisible()
  await card.getByText("HTML", { exact: true }).click()
  await card.getByRole("button", { name: "Export HTML" }).click()
  await again.press("Enter")
  await expect(card.getByRole("button", { name: "Export HTML" })).toBeFocused()
})

test("Open shared says what a link is, asks for its password and starts a task from a Plan", async ({
  page,
}) => {
  const dialog = await openDialog(page)
  await accessible(page)
  const link = dialog.getByRole("textbox", { name: "Link" })
  await link.fill("https://locked-harbour-1a2b3c4.shipstatic.com")
  const password = dialog.getByLabel("Password", { exact: true })
  await password.fill("not-it-at-all")
  await password.press("Enter")
  await expect(dialog.getByRole("alert")).toContainText("That is not the password")
  await accessible(page)
  await password.fill("harbour-moon")
  await dialog.getByRole("button", { name: "Unlock" }).click()
  await expect(dialog.getByTestId("shared-facts")).toContainText("Delivery notes on the invoice")
  await fits(page, dialog)
  await dialog.getByText("1 open comment").click()
  await expect(dialog.getByText("Should the note show on the reminder too?")).toBeVisible()
  await dialog.getByRole("button", { name: "See the page" }).click()
  await expect(page.locator("iframe").last()).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog.getByRole("button", { name: "See the page" })).toBeFocused()
  await expect(dialog.getByRole("radio", { name: /Start from this plan/ })).toBeChecked()
  // A task's project is chosen in New task; only what is kept asks for one here.
  await expect(dialog.getByRole("combobox", { name: "Project" })).toHaveCount(0)
  await accessible(page)
  await dialog.getByRole("button", { name: "Continue in New task" }).click()
  const card = page.getByTestId("new-task")
  await expect(card.getByTestId("shared-facts")).toContainText("Delivery notes on the invoice")
  await expect(card.getByTestId("new-task-field")).toBeFocused()
  // What it may do without asking stands above the footer, also in the lowest window.
  await expect(card.getByText("Permissions", { exact: true })).toBeInViewport({ ratio: 1 })
  await expect
    .poll(() =>
      card.locator(".q-nt-body").evaluate((body) => body.scrollHeight - body.clientHeight),
    )
    .toBeLessThanOrEqual(1)
  await expect(dialog).toHaveCount(0)
  await accessible(page)
  await card.getByRole("button", { name: "Remove this plan" }).click()
  await expect(card.getByRole("button", { name: "Start planning" })).toBeVisible()
})

test("a shared page takes the App's theme even while its frame has no width", async ({ page }) => {
  const file =
    '<head><script>document.documentElement.dataset.dark=matchMedia("(prefers-color-scheme: dark)").matches</script></head><p>Hello</p>'
  await page.goto(CHECKOUT)
  for (const theme of ["light", "dark"] as const) {
    const said = await page.evaluate(
      async (source) => {
        const frame = document.createElement("iframe")
        frame.style.width = "0"
        frame.srcdoc = source
        const loaded = new Promise((done) => frame.addEventListener("load", done))
        document.body.append(frame)
        await loaded
        return frame.contentDocument?.documentElement.dataset.dark
      },
      inAppTheme(file, theme),
    )
    expect(said).toBe(String(theme === "dark"))
  }
})

test("the next version of a page that is here, an ended link and one from elsewhere", async ({
  page,
}) => {
  const dialog = await openDialog(page)
  const link = dialog.getByRole("textbox", { name: "Link" })
  await link.fill("https://ended-harbour-1a2b3c4.shipstatic.com")
  await expect(dialog.getByTestId("shared-problem")).toContainText("has ended")
  await fits(page, dialog)
  await link.fill("https://example.com/plan")
  await expect(dialog.getByTestId("shared-problem")).toContainText("not a ShipStatic link")
  await accessible(page)
  await link.fill("https://again-harbour-1a2b3c4.shipstatic.com")
  const versions = dialog.getByTestId("shared-version")
  await expect(versions).toContainText(
    "Version 2 replaces version 1. Version 1 is kept in History.",
  )
  await fits(page, dialog)
  await accessible(page)
  await versions.getByRole("radio", { name: "Separate copy" }).click()
  await expect(dialog.getByRole("button", { name: "Save as artifact" })).toBeEnabled()
  await versions.getByRole("radio", { name: /New version of/ }).click()
  await dialog.getByRole("button", { name: "Save as new version" }).click()
  await expect(page).toHaveURL(/#\/artifact\//)
  await expect(dialog).toHaveCount(0)
})

test("a long title and many comments stay inside the dialog at every width", async ({
  page,
}, info) => {
  const comments = Array.from({ length: 40 }, (_, at) => ({
    remark: `Remark ${at + 1}: ${LONG}`,
    section: LONG,
  }))
  const body = {
    ...{ ok: true, ticket: "t", kind: "plan", title: LONG, purpose: "", round: 12, bytes: 1 },
    ...{ sharedAt: Date.parse("2026-10-01"), omitted: ["two films", "a font"], known: [] },
    ...{ comments, ways: ["plan", "page"] },
    contents: { ...STATE.contents, comments: 40, variations: 3, notes: 14 },
  }
  for (const [width, height] of [
    [1024, 720],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height })
    const dialog = await openDialog(page)
    await answers(page, "/api/shared/preview", { body })
    await dialog.getByRole("textbox", { name: "Link" }).fill(`${LINK}/?${"x".repeat(300)}`)
    await dialog.getByText("40 open comments").click()
    await fits(page, dialog)
    await page.screenshot({ path: info.outputPath(`open-shared-long-${width}.png`) })
  }
})

test("a file dropped anywhere on Artifacts opens in Open shared", async ({ page }) => {
  await page.goto("/app-demo/#/artifacts")
  const library = page.getByTestId("artifacts-page")
  await expect(library.getByTestId("artifacts-group").first()).toBeVisible()
  const dataTransfer = await page.evaluateHandle(() => {
    const data = new DataTransfer()
    data.items.add(new File(["<p>shared</p>"], "checkout.html", { type: "text/html" }))
    return data
  })
  await library.dispatchEvent("dragover", { dataTransfer })
  await expect(library).toHaveAttribute("data-drop", "true")
  await library.dispatchEvent("drop", { dataTransfer })
  const dialog = page.getByTestId("open-shared")
  await expect(dialog.getByTestId("shared-facts")).toContainText("Design, version 1")
  await expect(dialog.getByRole("textbox", { name: "Link" })).toHaveAttribute(
    "placeholder",
    "checkout.html",
  )
})

test("a shared link in a request fills the Plan in, on Home and in New task", async ({ page }) => {
  await page.goto("/app-demo/?home=quiet#/home")
  const home = page.getByTestId("quick-task")
  await home.locator("textarea").fill(`Keep the old layout. ${LINK}`)
  await expect(home.getByTestId("shared-facts")).toBeVisible()
  await expect(home.locator("textarea")).toHaveValue("Keep the old layout.")
  await expect(home.getByRole("button", { name: "Start from this plan" })).toBeVisible()
  await accessible(page)
  await page.goto("/app-demo/#/artifacts")
  await page.getByTestId("new-task-button").first().click()
  await page.getByRole("menuitem", { name: /Task/ }).click()
  const card = page.getByTestId("new-task")
  await card.getByTestId("new-task-field").fill(`${LINK}\nKeep the old layout.`)
  await expect(card.getByTestId("shared-facts")).toBeVisible()
  await expect(card.getByTestId("new-task-field")).toHaveValue("Keep the old layout.")
  await fits(page, card)
})

test("Start waits while a shared link in the request is locked or was not read", async ({
  page,
}) => {
  await page.goto("/app-demo/#/factories/acme-delivery?project=platform")
  await page.getByTestId("new-task-button").first().click()
  await page.getByRole("menuitem", { name: /Task/ }).click()
  const card = page.getByTestId("new-task")
  const field = card.getByTestId("new-task-field")
  const start = card.getByRole("button", { name: "Start planning" })
  await field.fill("https://ended-harbour.shipstatic.com/")
  await expect(card.getByTestId("shared-problem")).toBeVisible()
  await expect(card.getByTestId("new-task-note")).toContainText("beside the link")
  await expect(start).toBeDisabled()
  await fits(page, card)
  await field.fill("https://locked-harbour.shipstatic.com/")
  await expect(card.getByTestId("shared-password")).toBeVisible()
  await expect(card.getByTestId("new-task-note")).toContainText("Unlock the shared page")
  await expect(start).toBeDisabled()
  await card.getByLabel("Password", { exact: true }).fill("harbour-moon")
  await card.getByRole("button", { name: "Unlock" }).click()
  await expect(card.getByTestId("shared-facts")).toBeVisible()
  await expect(card.getByRole("button", { name: "Start from this plan" })).toBeEnabled()
})

test("a design that comes back never replaces a changed, newer or identical one by itself", async ({
  page,
}) => {
  const dialog = await openDialog(page)
  const link = dialog.getByRole("textbox", { name: "Link" })
  for (const [word, stands, chosen] of [
    ["design-back", null, "Update its task"],
    ["design-changed", "You changed it in “Usage billing”", "Start another task"],
    ["design-older", "newer than this one", "Start another task"],
    ["design-closed", "That task is closed.", "Start a task"],
  ] as const) {
    await link.fill(`https://${word}-1a2b3c4.shipstatic.com`)
    await expect(dialog.getByRole("radio", { name: chosen })).toBeChecked()
    const said = dialog.getByTestId("shared-stands")
    if (stands === null) await expect(said).toHaveCount(0)
    else await expect(said).toContainText(stands)
    await fits(page, dialog)
    await accessible(page)
  }
})

test("New task keeps the words and files on the way back, and asks what a second page is", async ({
  page,
}) => {
  const dialog = await openDialog(page)
  await dialog.getByRole("textbox", { name: "Link" }).fill("https://design-1a2b3c4.shipstatic.com")
  await dialog.getByRole("button", { name: "Continue in New task" }).click()
  const card = page.getByTestId("new-task")
  const field = card.getByTestId("new-task-field")
  await field.fill("On the checkout page.")
  await card.locator('input[type="file"]').setInputFiles({
    ...{ name: "notes.html", mimeType: "text/html", buffer: Buffer.from("<p>notes</p>") },
  })
  await expect(card.getByTestId("second-page")).toContainText("What is notes.html for?")
  await fits(page, card)
  await accessible(page)
  await card.getByRole("button", { name: "Attach as a reference" }).click()
  await expect(field).toBeFocused()
  await card.getByRole("button", { name: "Open shared" }).click()
  await expect(dialog.getByTestId("shared-facts")).toContainText("Checkout with saved cards")
  await dialog.getByRole("button", { name: "Continue in New task" }).click()
  await expect(field).toHaveValue("On the checkout page.")
  await expect(card.getByText("notes.html", { exact: true })).toBeVisible()
})

test("a returning link in New task names its task, and the Plan names the design it builds from", async ({
  page,
}) => {
  await page.goto("/app-demo/#/artifacts")
  await page.getByTestId("new-task-button").first().click()
  await page.getByRole("menuitem", { name: /Task/ }).click()
  const card = page.getByTestId("new-task")
  await card.getByTestId("new-task-field").fill("https://design-back-1a2b3c4.shipstatic.com")
  await expect(card.getByTestId("shared-belongs")).toContainText("It belongs to “Usage billing”")
  await card.getByRole("button", { name: "Update that task" }).click()
  await expect(
    page.getByTestId("open-shared").getByRole("radio", { name: "Update its task" }),
  ).toBeChecked()
  await page.setViewportSize({ width: 1728, height: 1000 })
  await page.goto(PLAN.replace("?", "?width=1728&builds-from&"))
  await page.getByRole("button", { name: /^Design Usage on the invoice/ }).click()
  const panel = page.getByTestId("fact-panel")
  await expect(panel).toContainText("Design, version 1")
  await accessible(page)
  await panel.getByRole("link", { name: "See the page" }).click()
  await expect(page).toHaveURL(/usage-invoice\.html/)
})

test("the + menu opens Open shared, and Escape gives the focus back", async ({ page }) => {
  await page.goto("/app-demo/#/artifacts")
  const plus = page.getByTestId("new-task-button").first()
  await plus.click()
  await page.getByRole("menuitem", { name: /Open shared/ }).click()
  await expect(page.getByTestId("open-shared")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByTestId("open-shared")).toHaveCount(0)
  await expect(plus).toBeFocused()
})
