import { expect, openBuiltApp, openNavigation, builtTest as test } from "./fixtures.ts"

test("the built App passes its current terminal colours to a new agent run", async ({
  app,
  page,
}) => {
  let colors: unknown
  await page.route("**/api/subagents", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        agents: [
          {
            agent: "claude-code",
            label: "Claude Code",
            file: "/fixture/settings",
            models: [],
            current: null,
            recommended: "opus",
            effort: null,
            efforts: [],
            runnable: true,
          },
        ],
      }),
    }),
  )
  await page.route("**/api/agent-runs", async (route) => {
    if (route.request().method() !== "POST") return route.continue()
    colors = route.request().postDataJSON().colors
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ error: "Palette checked; no agent started." }),
    })
  })
  await openBuiltApp(page, app)
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible()
  await openNavigation(page)
  await page.getByTestId("sidebar").getByTestId("new-task-button").click()
  await page.getByRole("menuitem", { name: /^Task/ }).click()
  await page.getByTestId("new-task-field").fill("QualityLayer test: check terminal colours")
  const card = page.getByTestId("new-task")
  await expect(card.getByRole("radio", { name: "In the App", exact: true })).toBeChecked()
  // The only project there is stands ready.
  await expect(card.getByRole("combobox", { name: "Project / folder" })).not.toContainText("Choose")
  await card.getByRole("button", { name: "Start planning", exact: true }).click()
  await expect(card).toContainText("Palette checked; no agent started.")
  expect(colors).toEqual({ fg: 0x171717, bg: 0xfafafa, cursor: 0x2076c5 })
  await expect(page.getByTestId("new-task-field")).toHaveValue(
    "QualityLayer test: check terminal colours",
  )
})

test("the compiled App keeps an edited theme when reopened and restores the default", async ({
  app,
  page,
}, info) => {
  await openBuiltApp(page, app)
  await openNavigation(page)
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await page.getByText("Appearance", { exact: true }).first().click()
  const group = page.getByTestId("theme")
  const button = (name: string) => group.getByRole("button", { name, exact: true })
  await group.getByRole("radio", { name: "Dark", exact: true }).click()
  await expect(group.getByRole("radio", { name: "Graphite" })).toBeChecked()
  await page.screenshot({ path: info.outputPath("compiled-gallery.png") })
  await button("Create").click()
  await group.getByLabel("Name", { exact: true }).fill("Night shift")
  await group.getByLabel("Text hex", { exact: true }).fill("#c1cbd9")
  await button("Save theme").click()
  await page.reload()
  await expect(group.getByRole("radio", { name: "Night shift" })).toBeChecked()
  await expect(page.locator("body")).toHaveCSS("color", "rgb(193, 203, 217)")
  await button("Use default").click()
  await expect(page.locator("body")).toHaveCSS("color", "rgb(203, 208, 215)")
  await group.getByRole("radio", { name: "System", exact: true }).click()
  await expect(group.getByRole("radio", { name: "System", exact: true })).toBeChecked()
})
