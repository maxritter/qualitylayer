import { accessible, expect, geometry, test } from "./fixtures.ts"

test("usage display choices and preserved statistics", async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 1000 })
  await page.goto("/app-demo/?usage=all&limits=weekly#/settings/usage")
  const percentages = page.getByRole("combobox", { name: "Subscription percentages" })
  await expect(percentages).toHaveText("Used")
  await expect(page.getByRole("switch", { name: "Show usage in the menu bar" })).toBeChecked()
  await expect(page.getByTestId("usage-chart")).toBeVisible()
  await expect(
    page.getByRole("table", { name: "By agent", exact: true }).locator("tbody tr"),
  ).toHaveCount(8)
  await page.getByText("Menu bar readings", { exact: true }).click()
  const choices = page.getByRole("group", { name: "Choose menu bar readings" })
  await expect(choices.locator(".q-usage-agent")).toHaveCount(9)
  await expect(choices.getByText("This week · Fable (%)", { exact: true })).toBeVisible()
  await expect(choices.getByRole("checkbox").first()).toBeChecked()
  await choices.getByRole("checkbox").first().uncheck()
  await expect(choices.getByRole("checkbox").first()).not.toBeChecked()
  await percentages.click()
  await page.getByRole("option", { name: "Remaining", exact: true }).click()
  await expect(page.getByTestId("limit-window").first().locator(".q-lim-n")).toHaveText("93 %")
  await page.getByRole("combobox", { name: "Daily total" }).click()
  await page.getByRole("option", { name: "All usage at API prices ($)" }).click()
  await expect(page.getByTestId("usage-total").locator(".q-ug-big")).toHaveText(/^\$[\d,.]+$/)
  await expect(page.getByTestId("usage-total").locator(".q-ug-big")).toHaveAttribute(
    "title",
    "Usage at API prices · not a bill",
  )
  const measure = page.getByRole("radiogroup", { name: "Chart shows" })
  await expect(measure.getByRole("radio", { name: "Cost", exact: true })).toBeVisible()
  const boxes = await measure
    .getByRole("radio")
    .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top))
  expect(new Set(boxes).size).toBe(1)
  const legend = page.locator(".q-ug-legend")
  expect(
    new Set(
      await legend
        .locator(".q-ug-key")
        .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top)),
    ).size,
  ).toBe(1)
  await page.getByTestId("usage-history").screenshot({ path: info.outputPath("usage-history.png") })
  await expect(page.getByTestId("usage-kinds")).toBeVisible()
  await expect(page.getByTestId("usage-breakdown")).toBeVisible()
  await geometry(page)
  await accessible(page)
  await page
    .getByTestId("usage-display-settings")
    .screenshot({ path: info.outputPath("usage-settings.png") })
  await page.getByRole("switch", { name: "Show usage in the menu bar" }).uncheck()
  await expect(page.getByRole("combobox", { name: "Daily total" })).toBeDisabled()
  await expect(choices.getByRole("checkbox").first()).toBeDisabled()
  await page.reload()
  await expect(percentages).toHaveText("Remaining")
  await expect(page.getByRole("switch", { name: "Show usage in the menu bar" })).not.toBeChecked()
})
