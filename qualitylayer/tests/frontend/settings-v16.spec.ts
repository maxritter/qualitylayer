// QualityLayer v16 Settings: General (New tasks + preferences + ql/standard link), Models (4 machine
// role defaults without global Second Opinion pairing matrix), Webhooks (renamed outbound),
// Memory (Git-sharing boundary block), legacy route aliases, and Settings search aliases.

import { accessible, expect, geometry, test } from "./fixtures.ts"

const V16_SECTIONS = [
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
    test(`v16 Settings sections render cleanly at ${width}px, ${scheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 720 })
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto("/app-demo/#/settings/interaction")
      await expect(page).toHaveURL(/#\/settings\/interaction$/)
      const nav = page.getByTestId("settings-nav")
      await expect(nav).toBeVisible()
      const sections = nav.getByRole("navigation", { name: "Settings sections" })
      await expect(sections.getByRole("button")).toHaveText(V16_SECTIONS.map(([, label]) => label))

      for (const [id, label] of ["general", "models", "memory", "webhooks"].map(
        (key) => V16_SECTIONS.find(([sid]) => sid === key) as (typeof V16_SECTIONS)[number],
      )) {
        await sections.getByRole("button", { name: label, exact: true }).click()
        await expect(page).toHaveURL(new RegExp(`#/settings/${id}$`))
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(label)
        await expect(page.locator(".q-sg:not(:has(> .q-sg-h > h2))")).toHaveCount(0)
        await geometry(page)
        await accessible(page)
      }
    })

test("General keeps only approved personal/machine rows and links workflow mechanics to ql/standard", async ({
  page,
}) => {
  await page.goto("/app-demo/#/settings/interaction")
  await expect(page.getByTestId("general-settings")).toBeVisible()
  await expect(page.locator('main[data-testid="settings"]')).toBeVisible()
  await expect(page.getByTestId("standard-defaults-link")).toContainText("Standard")
  await expect(
    page
      .getByTestId("standard-defaults-link")
      .getByRole("link", { name: "Customize Standard defaults" }),
  ).toHaveAttribute("href", "#/factories/ql%2Fstandard")
  await expect(page.getByTestId("default-factory-row")).toBeVisible()
  // Repositories that follow the default are one count; only pins get rows.
  await expect(page.getByTestId("repository-overrides")).toBeVisible()
  await expect(page.getByTestId("overrides-count")).toHaveText("4 repositories follow Standard.")
  await expect(page.getByTestId("instructions-row")).toBeVisible()
  await expect(page.getByTestId("herdr-panel")).toBeVisible()
  await expect(page.getByTestId("dependency-advisories")).toBeVisible()
  // Workflow mechanics moved out of General to Factories › ql/standard.
  await expect(page.getByTestId("gate-mode-row")).toHaveCount(0)
  await expect(page.getByTestId("plan-handover-row")).toHaveCount(0)
  await expect(page.getByTestId("second-opinion")).toHaveCount(0)
  // Switching Dependency advisories discloses local vs osv.dev honestly.
  await page
    .getByTestId("dependency-advisories-choice")
    .getByRole("radio", { name: /Local copy/i })
    .click()
  await expect(page.getByTestId("dependency-advisories")).toContainText("no package names are sent")
})

test("Models shows the 4 machine role defaults and removes the global Second opinion pairing matrix", async ({
  page,
}) => {
  await page.goto("/app-demo/#/settings/models")
  const roles = page.getByTestId("models-roles")
  await expect(roles).toBeVisible()
  for (const roleId of ["ql/planner", "ql/builder", "ql/reviewer", "ql/fast"]) {
    await expect(roles).toContainText(roleId)
  }
  // All 4 model pickers share one vertical column even when Reviewer & Fast have no effort picker.
  const lefts = await roles
    .locator(".q-role-picks > :first-child")
    .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)))
  expect(lefts).toHaveLength(4)
  const firstLeft = lefts[0] ?? 0
  for (const x of lefts) {
    expect(Math.abs(x - firstLeft)).toBeLessThanOrEqual(2)
  }
  await expect(
    page.getByTestId("models-pairings-note").getByRole("link", { name: "Open ql/standard" }),
  ).toHaveAttribute("href", /^#\/factories\/ql%2Fstandard(\?project=.*)?$/)
  await expect(page.getByTestId("second-opinion-pair")).toHaveCount(0)
})

test("Webhooks keeps outbound functionality and points inbound schedules to Factories › Automations", async ({
  page,
}) => {
  await page.goto("/app-demo/#/settings/webhooks")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Webhooks")
  await expect(page.getByTestId("webhooks-list")).toBeVisible()
  await expect(page.getByTestId("webhooks-inbound-note")).toContainText("Factories › Automations")
  // The demo's discovered watcher opens on its own Automations tab, never on another blueprint.
  await expect(
    page.getByTestId("webhooks-inbound-note").getByRole("link", { name: "Open watcher" }),
  ).toHaveAttribute("href", /^#\/factories\/pr-watcher\?project=[^&]+&tab=automations$/)
})

test("Memory shows the Git-sharing clarity block separating Factories, Project lessons, and Yours", async ({
  page,
}) => {
  await page.goto("/app-demo/#/settings/memory")
  const table = page.getByTestId("memory-git-boundaries")
  await expect(table).toBeVisible()
  await expect(table).toContainText(".qualitylayer/factories/<name>/")
  await expect(table).toContainText("docs/memories/<author>/")
  await expect(table).toContainText("Only on this computer")
})

test("Legacy route aliases and Settings search resolve Workflow, Automations, and second opinion cleanly", async ({
  page,
}) => {
  await page.goto("/app-demo/#/settings/workflow")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("General")
  await expect(
    page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "General", exact: true }),
  ).toHaveAttribute("aria-current", "page")

  await page.goto("/app-demo/#/settings/automations")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Webhooks")

  const search = page.getByRole("searchbox", { name: "Find a setting" })
  const sections = page.getByRole("navigation", { name: "Settings sections" })

  await search.fill("Workflow")
  await expect(sections.getByRole("button").first()).toHaveText("General")

  await search.fill("Interaction")
  await expect(sections.getByRole("button").first()).toHaveText("General")

  await search.fill("Automations")
  await expect(sections.getByRole("button").first()).toHaveText("Webhooks")

  await search.fill("second opinion")
  await expect(sections.getByRole("button").first()).toHaveText("Models")
})

test("General › Add override pins one repository, keeps it after a reload, and Follow default removes it", async ({
  page,
}, info) => {
  await page.goto("/app-demo/#/settings/general")
  const overrides = page.getByTestId("repository-overrides")
  await expect(page.getByTestId("overrides-count")).toHaveText("4 repositories follow Standard.")
  const add = overrides.getByRole("button", { name: "Add override" })
  await add.click()
  const dialog = page.getByTestId("add-override-dialog")
  await expect(dialog.getByRole("heading", { name: "Add repository override" })).toBeVisible()
  const find = dialog.getByRole("searchbox", { name: "Repository" })
  await expect(find).toBeFocused()
  const settled = () =>
    dialog.evaluate((node) => Promise.all(node.getAnimations().map((motion) => motion.finished)))
  await settled()
  const top = (await dialog.boundingBox())?.y ?? 0
  await find.fill("platform")
  await find.press("Enter")
  await expect(dialog.getByTestId("override-chosen")).toContainText("/demo/acme/platform")
  // The dialog's top edge holds between its two steps.
  expect(Math.abs(((await dialog.boundingBox())?.y ?? 0) - top)).toBeLessThanOrEqual(1)
  const save = dialog.getByRole("button", { name: "Save override" })
  await expect(save).toBeDisabled()
  await dialog.getByRole("combobox", { name: "Factory" }).click()
  const menu = page.getByRole("listbox")
  await expect(menu.getByRole("option", { name: /Standard/ })).toContainText("Current default")
  await expect(menu.getByRole("option", { name: /pr-watcher/ })).toHaveCount(0)
  await page.screenshot({ path: info.outputPath("add-override-factory.png") })
  await menu.getByRole("option", { name: /acme-delivery/ }).click()
  await expect(save).toBeEnabled()
  await accessible(page)
  await save.click()
  await expect(dialog).toHaveCount(0)
  await expect(add).toBeFocused()
  await expect(page.getByTestId("overrides-count")).toHaveText("3 repositories follow Standard.")
  const row = page.getByTestId("default-factory-repo-platform")
  await expect(
    row.getByRole("combobox", { name: "Default factory for acme/platform" }),
  ).toContainText("acme-delivery")
  await geometry(page)
  await page.screenshot({ path: info.outputPath("general-pinned.png") })

  await page.reload()
  await expect(page.getByTestId("default-factory-repo-platform")).toBeVisible()
  await page.getByRole("button", { name: "Follow default for acme/platform" }).click()
  await expect(page.getByTestId("default-factory-repo-platform")).toHaveCount(0)
  await expect(page.getByTestId("overrides-count")).toHaveText("4 repositories follow Standard.")
  await expect(page.getByTestId("overrides-count")).toBeFocused()
})
