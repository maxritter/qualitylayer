import AxeBuilder from "@axe-core/playwright"
import { accessible, expect, geometry, openNavigation, test } from "./fixtures.ts"

test("Home composition opens an actual task destination", async ({ page }) => {
  await page.goto("/app-demo/#/home")
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible()
  // Home is personal and one column: Needs you above Running, full width; no spending or Shipped.
  const needs = page.getByRole("region", { name: "Needs you" })
  const running = page.getByRole("region", { name: "Running" })
  await expect(needs).toBeVisible()
  await expect(running).toBeVisible()
  await expect(page.getByTestId("home-spending")).toHaveCount(0)
  await expect(page.getByTestId("home-side-column")).toHaveCount(0)
  await expect(page.getByRole("region", { name: "Your shipped tasks" })).toHaveCount(0)
  const [top, below] = [await needs.boundingBox(), await running.boundingBox()]
  expect(below?.y ?? 0).toBeGreaterThanOrEqual((top?.y ?? 0) + (top?.height ?? 0))
  expect(Math.abs((below?.width ?? 0) - (top?.width ?? 1))).toBeLessThanOrEqual(1)
  await geometry(page)
  await accessible(page)
  const row = page.getByTestId("home-task").first()
  const id = await row.getAttribute("data-task-id")
  await row.click()
  await expect(page.getByTestId("task-view")).toBeVisible()
  expect(new URL(page.url()).hash).toContain(`/task/${encodeURIComponent(id ?? "")}`)
})

test("Settings navigation and stored theme survive browser refresh", async ({ page }) => {
  await page.goto("/app-demo/#/home")
  await openNavigation(page)
  const toggle = page.getByTestId("theme-toggle")
  const target = (await toggle.getAttribute("aria-label")) === "Dark theme" ? "dark" : "light"
  await toggle.click()
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const sections = page.getByRole("navigation", { name: "Settings sections" })
  const section = (name: string) => sections.getByRole("button", { name, exact: true })
  await section("Models").click()
  await expect(section("Models")).toHaveAttribute("aria-current", "page")
  await section("General").click()
  await page.reload()
  await expect(page.getByRole("heading", { name: "General", exact: true })).toBeVisible()
  await expect(section("General")).toHaveAttribute("aria-current", "page")
  await expect(page.locator("html")).toHaveAttribute("data-theme", target)
  await geometry(page)
  await accessible(page)
  // Tab walks the sections in order, the arrow keys do too, and Enter opens one.
  await section("General").focus()
  await page.keyboard.press("Tab")
  await expect(section("Agents")).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await expect(section("General")).toBeFocused()
  const below = (await sections.getByRole("button").count()) - 1
  for (let i = 0; i < below; i++) await page.keyboard.press("ArrowDown")
  await expect(section("About")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(section("About")).toHaveAttribute("aria-current", "page")
  await expect(page.getByRole("heading", { name: "About", exact: true })).toBeVisible()
})

test("avatar regression is detected and the established contrast token passes", async ({
  page,
}) => {
  await page.goto("/app-demo/#/home")
  await openNavigation(page)
  // The avatar's name says whose account it is: "Account: <name> · <licence>".
  const avatar = page.getByRole("button", { name: /^Account\b/ }).locator(".q-av")
  await avatar.evaluate((element) => element.setAttribute("data-qa-avatar", "true"))
  if (test.info().project.name.endsWith("light")) {
    await avatar.evaluate((element) => {
      ;(element as HTMLElement).style.color = "var(--ql-accent)"
    })
    const old = await new AxeBuilder({ page })
      .include("[data-qa-avatar]")
      .withRules("color-contrast")
      .analyze()
    expect(old.violations.map((finding) => finding.id)).toContain("color-contrast")
    await avatar.evaluate((element) => {
      ;(element as HTMLElement).style.removeProperty("color")
    })
  }
  const fixed = await new AxeBuilder({ page })
    .include("[data-qa-avatar]")
    .withRules("color-contrast")
    .analyze()
  expect(fixed.violations).toEqual([])
})
