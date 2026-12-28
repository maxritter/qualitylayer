import { createDemoMemory } from "../../src/ui/demo/memory.ts"
import { accessible, expect, geometry, test } from "./fixtures.ts"

test("Memory Settings keeps the App style cascade, bounded pages and keyboard consent", async ({
  page,
}) => {
  await page.goto("/app-demo/#/settings/memory")
  const settings = page.getByTestId("memory-settings")
  await expect(
    settings.getByRole("button", { name: /Keep payment retries idempotent/ }).first(),
  ).toBeVisible()
  await expect(page.locator(".st-page h1")).toHaveCSS("font-size", "19px")
  await expect(page.locator(".st-page h1")).toHaveCSS("font-weight", "600")
  const firstRow = settings.locator(".q-sr").first()
  await expect(firstRow).toHaveCSS("display", "grid")
  await expect(firstRow).toHaveCSS("padding-top", "12px")
  await expect(firstRow).toHaveCSS("padding-left", "16px")
  if ((page.viewportSize()?.width ?? 1440) <= 600) {
    const touchArea = await settings
      .getByRole("switch", { name: "Remember useful lessons" })
      .evaluate((element) => {
        const pseudo = getComputedStyle(element, "::after")
        return { width: Number.parseFloat(pseudo.width), height: Number.parseFloat(pseudo.height) }
      })
    expect(touchArea.width).toBeGreaterThanOrEqual(44)
    expect(touchArea.height).toBeGreaterThanOrEqual(44)
  }
  await expect(settings.locator(".q-memory-item")).toHaveCount(4)
  await expect(settings.getByText("Search to find more.")).toBeVisible()
  await expect(settings.getByRole("button", { name: "Next", exact: true })).toHaveCount(0)
  await settings.getByRole("searchbox", { name: "Search saved memories" }).fill("e")
  await settings.getByRole("searchbox", { name: "Search saved memories" }).press("Enter")
  const seed = createDemoMemory()
  let expected = await seed.list({ query: "e", state: "active", limit: 10 })
  // The seed has 32 records; its two retired lessons do not belong to the active search.
  expect(expected.total).toBe(30)
  for (let pageNumber = 0; pageNumber < 3; pageNumber++) {
    await expect(settings.locator(".q-memory-item")).toHaveCount(10)
    await expect(settings.locator(".q-memory-item-title")).toHaveText(
      expected.items.map((memory) => memory.title),
    )
    const next = settings.getByRole("button", { name: "Next", exact: true })
    if (expected.next === null) {
      expect(pageNumber).toBe(2)
      await expect(next).toBeDisabled()
    } else {
      await expect(next).toBeEnabled()
      await next.click()
      expected = await seed.list({ query: "e", state: "active", limit: 10, cursor: expected.next })
    }
  }
  await settings.getByRole("button", { name: "Clear filters", exact: true }).click()
  await expect(settings.locator(".q-memory-item")).toHaveCount(4)
  await expect(settings.getByRole("button", { name: "Next", exact: true })).toHaveCount(0)
  await geometry(page)
  await accessible(page)

  const manage = settings.getByRole("button", { name: "Manage projects", exact: true })
  await manage.click()
  const dialog = page.getByRole("dialog")
  const settle = async () =>
    dialog.evaluate(async (element) => {
      await Promise.all(
        element.getAnimations().map((animation) => animation.finished.catch(() => {})),
      )
    })
  const share = dialog.getByRole("switch", { name: "Store lessons in Git for acme/payments" })
  const exportNow = dialog.getByRole("button", { name: "Export now" })
  await expect(share).toHaveAttribute("aria-checked", "false")
  await expect(exportNow).toBeDisabled()
  await expect(dialog.getByText("Changes save immediately.")).toBeVisible()
  await expect(dialog.getByText(/Anyone with repository access/)).toBeVisible()
  await share.focus()
  await page.keyboard.press("Space")
  await expect(share).toHaveAttribute("aria-checked", "true")
  await expect(exportNow).toBeEnabled()
  await page.keyboard.press("Space")
  await expect(share).toHaveAttribute("aria-checked", "false")
  await expect(exportNow).toBeDisabled()
  await settle()
  await geometry(page)
  await accessible(page)
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(manage).toBeFocused()

  await settings
    .getByRole("button", { name: /Keep payment retries idempotent/ })
    .first()
    .click()
  const use = dialog.getByRole("switch", { name: "Use in future tasks" })
  await expect(use).toHaveAttribute("aria-checked", "true")
  await settle()
  await accessible(page)
  await use.click()
  await expect(use).toHaveAttribute("aria-checked", "false")
  await use.click()
  await expect(use).toHaveAttribute("aria-checked", "true")
  await page.keyboard.press("Escape")
  await settings.getByRole("switch", { name: "Remember useful lessons" }).click()
  await expect(settings.getByText(/Paused. QualityLayer stops saving/)).toBeVisible()
  await expect(settings.locator(".q-memory-item")).toHaveCount(4)
})

test("a lesson is pinned from its dialog, and the sixth in a project is refused with the reason", async ({
  page,
}) => {
  // acme/payments has five lessons pinned, the most a project holds.
  await page.goto("/app-demo/?memoryState=pinned#/settings/memory/pay")
  const settings = page.getByTestId("memory-settings")
  await settings.getByRole("searchbox", { name: "Search saved memories" }).fill("e")
  await settings.getByRole("searchbox", { name: "Search saved memories" }).press("Enter")
  const rows = settings.locator(".q-memory-item")
  await expect(rows).toHaveCount(7)
  const dialog = page.getByRole("dialog")
  const pin = dialog.getByRole("switch", { name: "Pin to every session" })
  await rows.nth(5).click()
  await expect(pin).toHaveAttribute("aria-checked", "false")
  await expect(pin).toBeDisabled()
  await expect(dialog.getByText("5 are pinned here. Unpin one first.")).toBeVisible()
  await dialog.evaluate(async (element) => {
    await Promise.all(
      element.getAnimations().map((animation) => animation.finished.catch(() => {})),
    )
  })
  await geometry(page)
  await accessible(page)
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  // Unpinning one frees a place: the same lesson can now be pinned.
  await rows.nth(0).click()
  await expect(pin).toHaveAttribute("aria-checked", "true")
  await pin.click()
  await expect(pin).toHaveAttribute("aria-checked", "false")
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await rows.nth(5).click()
  await expect(pin).toBeEnabled()
  await pin.click()
  await expect(pin).toHaveAttribute("aria-checked", "true")
})
