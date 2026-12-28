// Settings in the sidebar's place, in the real App on the demo: at 1440 and 1024 px wide, in both
// themes, every section opens full width beside its own sidebar, with no top bar, no overflow and no
// axe violation; Back returns to the page before; the search opens a section and brings a row into view.

import { accessible, expect, geometry, openNavigation, test } from "./fixtures.ts"

const SECTIONS = [
  ["general", "General"],
  ["agents", "Agents"],
  ["models", "Models"],
  ["sessions", "Sessions"],
  ["machines", "Machines"],
  ["memory", "Memory"],
  ["source", "Git and editor"],
  ["sharing", "Sharing"],
  ["webhooks", "Webhooks"],
  ["notifications", "Notifications"],
  ["appearance", "Appearance"],
  ["usage", "Usage"],
  ["licence", "Licence"],
  ["about", "About"],
] as const

for (const width of [1440, 1024])
  for (const scheme of ["light", "dark"] as const)
    test(`every section opens in the Settings sidebar's place at ${width}px, ${scheme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 720 })
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto("/app-demo/#/settings/workflow")
      const nav = page.getByTestId("settings-nav")
      await expect(nav).toBeVisible()
      // The task list and the top bar step aside: nothing says "Settings" twice.
      await expect(page.getByTestId("sidebar")).toHaveCount(0)
      await expect(page.getByTestId("top-bar")).toHaveCount(0)
      const sections = nav.getByRole("navigation", { name: "Settings sections" })
      await expect(sections.getByRole("button")).toHaveText(SECTIONS.map(([, label]) => label))

      for (const [id, label] of SECTIONS) {
        await sections.getByRole("button", { name: label, exact: true }).click()
        await expect(page).toHaveURL(new RegExp(`#/settings/${id}$`))
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(label)
        await expect(page.getByTestId("settings-lead")).toBeVisible()
        await expect(page.getByTestId("settings")).toBeVisible()
        await expect(sections.getByRole("button", { name: label, exact: true })).toHaveAttribute(
          "aria-current",
          "page",
        )
        // Every group on the page has its header, and its status sits there.
        await expect(page.locator(".q-sg:not(:has(> .q-sg-h > h2))")).toHaveCount(0)
        await geometry(page)
        await accessible(page)
        if (id === "about")
          await page.screenshot({ path: info.outputPath(`${id}-${width}-${scheme}.png`) })
      }
    })

test("Back returns to the task the person came from, and the Settings sidebar is gone", async ({
  page,
}) => {
  await page.goto("/app-demo/#/home")
  const row = page.getByTestId("home-task").first()
  const id = await row.getAttribute("data-task-id")
  await row.click()
  await expect(page.getByTestId("task-view")).toBeVisible()
  const place = page.url()
  await openNavigation(page)
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await expect(page.getByTestId("settings-nav")).toBeVisible()
  await page.getByRole("button", { name: "About", exact: true }).click()
  await page.getByRole("button", { name: "Back", exact: true }).click()
  await expect(page.getByTestId("task-view")).toBeVisible()
  expect(page.url()).toBe(place)
  expect(new URL(page.url()).hash).toContain(encodeURIComponent(id ?? ""))
  await expect(page.getByTestId("settings-nav")).toHaveCount(0)
})

test("the search finds sections by what they hold and rows by their label", async ({ page }) => {
  await page.goto("/app-demo/#/settings/workflow")
  const search = page.getByRole("searchbox", { name: "Find a setting" })
  const sections = page.getByRole("navigation", { name: "Settings sections" })
  await search.fill("sound")
  await expect(sections.getByRole("button")).toHaveText(["Notifications", "Play a sound with it"])
  await search.fill("quit")
  await expect(sections.getByRole("button")).toHaveText(["Sessions", "When you quit the App"])
  await sections.getByRole("button", { name: "When you quit the App" }).click()
  await expect(page).toHaveURL(/#\/settings\/sessions$/)
  const row = page.locator(".q-sr[data-found]")
  await expect(row).toContainText("When you quit the App")
  await expect(row).toBeInViewport()
  await search.fill("zzz")
  await expect(page.getByText("No setting matches")).toBeVisible()
  await search.press("Escape")
  await expect(search).toHaveValue("")
})

test("keyboard order: Back, the search, the sections one after another, then the page", async ({
  page,
}) => {
  await page.goto("/app-demo/#/settings/workflow")
  await page.getByRole("button", { name: "Back", exact: true }).focus()
  await page.keyboard.press("Tab")
  await expect(page.getByRole("searchbox", { name: "Find a setting" })).toBeFocused()
  await page.keyboard.press("Tab")
  const sections = page.getByRole("navigation", { name: "Settings sections" })
  await expect(sections.getByRole("button", { name: "General", exact: true })).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(sections.getByRole("button", { name: "Agents", exact: true })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(sections.getByRole("button", { name: "Models", exact: true })).toBeFocused()
  await page.keyboard.press("End")
  await expect(sections.getByRole("button", { name: "About", exact: true })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/#\/settings\/about$/)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("About")
})

test("About keeps its update channel: Stable, then Beta, each saved and shown in the version line", async ({
  page,
}) => {
  await page.goto("/app-demo/#/settings/about")
  const radio = (name: string) =>
    page.getByRole("radiogroup", { name: "Update channel" }).getByRole("radio", { name })
  await expect(radio("Stable")).toBeVisible()
  const foot = page.getByTestId("settings-nav").locator(".q-set-ver")
  for (const [choice, line] of [
    ["Stable", /up to date$/],
    ["Beta", /· Beta$/],
  ] as const) {
    await radio(choice).click()
    await expect(radio(choice)).toHaveAttribute("aria-checked", "true")
    await page.reload()
    await expect(radio(choice)).toHaveAttribute("aria-checked", "true")
    await page.getByRole("button", { name: "General", exact: true }).click()
    await expect(foot).toHaveText(line)
    await page.getByRole("button", { name: "About", exact: true }).click()
  }
})

test("a row found in the section already open is marked and in view", async ({ page }) => {
  await page.goto("/app-demo/#/settings/sessions")
  const search = page.getByRole("searchbox", { name: "Find a setting" })
  await search.fill("quit")
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "When you quit the App" })
    .click()
  await expect(page).toHaveURL(/#\/settings\/sessions$/)
  await expect(page.locator(".q-sr[data-found]")).toContainText("When you quit the App")
  // the mark goes by itself
  await expect(page.locator("[data-found]")).toHaveCount(0, { timeout: 6000 })
})

test("with the task list hidden, Settings still open with their sidebar and no top bar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/app-demo/#/home")
  await page.getByRole("button", { name: "Hide the task list" }).click()
  await expect(page.getByTestId("sidebar")).toBeHidden()
  await page.evaluate(() => {
    window.location.hash = "#/settings/about"
  })
  await expect(page.getByTestId("settings-nav")).toBeVisible()
  await expect(page.getByTestId("top-bar")).toHaveCount(0)
  await expect(page.getByRole("separator", { name: "Resize the sidebar" })).toBeVisible()
  await page.getByRole("button", { name: "Back", exact: true }).click()
  await expect(page.getByTestId("home")).toBeVisible()
  await expect(page.getByTestId("settings-nav")).toHaveCount(0)
  // the hidden list has nothing to focus: the page's own heading takes it, not the body
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused()
})

test("a picker's list is at least as wide as its widest option and never wraps one", async ({
  page,
}) => {
  await page.goto("/app-demo/#/settings/sessions")
  const pickers = page.getByTestId("settings").getByRole("combobox")
  await expect(pickers.first()).toBeVisible()
  const count = await pickers.count()
  for (let at = 0; at < count; at++) {
    await pickers.nth(at).click()
    const list = page.getByRole("listbox")
    await expect(list).toBeVisible()
    const measured = await list.evaluate((popup) => {
      const items = Array.from(popup.querySelectorAll<HTMLElement>("[role=option]"))
      return {
        popup: popup.getBoundingClientRect().width,
        // each option's content, and whether it fits on one line
        widest: Math.max(...items.map((item) => item.scrollWidth)),
        wrapped: items.filter(
          (item) =>
            item.getBoundingClientRect().height >
            2 * Number.parseFloat(getComputedStyle(item).lineHeight || "20"),
        ).length,
        tall: items.map((item) => item.getBoundingClientRect().height),
      }
    })
    // a pixel of rounding is not a wrapped name
    expect(measured.popup).toBeGreaterThanOrEqual(measured.widest - 1)
    expect(Math.max(...measured.tall)).toBeLessThan(38)
    expect(measured.wrapped).toBe(0)
    await page.keyboard.press("Escape")
  }
})
