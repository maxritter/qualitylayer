import { expect, test } from "./fixtures.ts"

test("the View menu's Agent filter scopes Home, and Any brings everything back", async ({
  page,
}) => {
  await page.goto("/app-demo/")
  const home = page.getByTestId("home")
  await expect(home).toBeVisible()
  const homeRows = () => home.locator(".hf-task .hf-title").allTextContents()
  const chooseAgent = async (name: string) => {
    await page.getByRole("button", { name: "View options", exact: true }).click()
    await page.getByTestId("view-menu").getByRole("combobox", { name: "Agent" }).click()
    await page.getByRole("option", { name, exact: true }).click()
    await page.keyboard.press("Escape")
    await page.keyboard.press("Escape")
  }
  const all = await homeRows()
  expect(all).toContain("Usage-based billing")
  await chooseAgent("Codex")
  const codex = await homeRows()
  expect(codex.length).toBeLessThan(all.length)
  expect(codex).not.toContain("Usage-based billing")
  await chooseAgent("Any")
  expect(await homeRows()).toEqual(all)
})
