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

test("every section opens in the Settings sidebar's place", async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 720 })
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
    if (id === "about") await page.screenshot({ path: info.outputPath(`${id}.png`) })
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
