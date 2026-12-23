import { expect, test } from "./fixtures.ts"
import { ACCOUNT_WIREFRAME, mountDocument } from "./stop-document.ts"

// A document that draws a ```wireframe fence keeps it: at a stop without a page, and in the Reader.
for (const place of ["stop", "Reader"] as const) {
  test(`a safe wireframe fits the ${place} and pins its exact box`, async ({ page }) => {
    await mountDocument(page, { markdown: ACCOUNT_WIREFRAME, place })
    const visual = page.getByTestId("wireframe").first()
    await expect(visual).toBeVisible()
    const frame = visual.locator("iframe")
    await expect(frame).toHaveAttribute("sandbox", "allow-scripts")
    const inside = frame.contentFrame()
    await expect(
      inside.getByRole("heading", { name: "Account billing", exact: true }),
    ).toBeVisible()
    await expect(inside.getByText("Finance approval required")).toBeVisible()
    const room = await visual.boundingBox()
    const viewport = page.viewportSize()
    if (room === null || viewport === null) throw new Error("wireframe has no geometry")
    expect(room.x + room.width).toBeLessThanOrEqual(viewport.width)
    if (viewport.width < 640) {
      const buttons = await visual
        .locator(".visual-bar button")
        .evaluateAll((elements) => elements.map((el) => el.getBoundingClientRect().width))
      expect(buttons.every((width) => width >= 44)).toBe(true)
    }
    await visual.getByRole("button", { name: "Show the source", exact: true }).click()
    await expect(visual.locator("pre")).toContainText("name: account-billing-mode")
    await visual.getByRole("button", { name: "Show the source", exact: true }).click()
    await visual.getByRole("button", { name: "Open the wireframe fullscreen" }).click()
    await expect(page.getByTestId("fence-fullscreen")).toBeVisible()
    await page.getByRole("button", { name: "Close fullscreen", exact: true }).click()
    await expect(page.getByTestId("fence-fullscreen")).not.toBeVisible()
  })
}
