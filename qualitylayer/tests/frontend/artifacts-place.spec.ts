// The Artifacts place in the source demo, at 1440 px in light and dark: the Library's project
// groups and compact rows (a preview on demand, a row's menu, Archived, search), no horizontal
// overflow, axe clean; an artifact opened from its row clicks like the real thing (a button inside the
// App Model's fixture counts, a link inside it switches the page in the picker) and Artifacts brings the list back
// as it was; and its sidebar is a column.

import type { Page } from "@playwright/test"
import { expectOpenPage, pagePicker, pageRows } from "../helpers/pagePicker.ts"
import { accessible, expect, test } from "./fixtures.ts"

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const escaped = await page.locator("[data-testid=artifacts-page] .ds-body").evaluate((body) => {
    const box = body.getBoundingClientRect()
    return [...body.querySelectorAll("button, section")]
      .filter((el) => {
        const rect = el.getBoundingClientRect()
        return rect.width > 0 && (rect.right > box.right + 1 || rect.left < box.left - 1)
      })
      .map((el) => el.getAttribute("data-artifact") ?? el.getAttribute("aria-label"))
  })
  expect(escaped, "nothing may spill out of the page").toEqual([])
}

/** Playwright's hit test does not follow a scaled frame: the artifact is looked at at 100 %. */
async function actualSize(page: Page) {
  const canvas = page.getByTestId("artifact-canvas")
  await canvas.focus()
  await expect
    .poll(
      async () => {
        const scale = await canvas.getAttribute("data-scale")
        if (scale !== "1") await page.keyboard.press(Number(scale) > 1 ? "-" : "+")
        return scale
      },
      { timeout: 15_000, intervals: [100, 150, 250] },
    )
    .toBe("1")
}

const appModel = (page: Page) => page.locator('.lib-title[data-lib="web:app-model"]')

test("the Artifacts place is the Library: project groups, compact rows, a preview on demand, Archived and search", async ({
  page,
}) => {
  await page.goto("/app-demo/#/artifacts")
  await expect(page.getByRole("heading", { name: "Artifacts", exact: true })).toBeVisible()
  const groups = page.getByTestId("artifacts-group")
  // The project groups stay available regardless of recency ordering.
  await expect(groups).toHaveCount(3)
  await expect(
    groups
      .filter({ has: page.locator(".lib-title[data-lib='web:app-model']") })
      .locator(".lib-pc")
      .first(),
  ).toHaveAttribute("aria-label", "4 artifacts")
  await expect(page.getByText("Shared with you")).toHaveCount(0)
  await expect(page.getByTestId("library-row").first()).toBeVisible()
  // Task drafts stay in their task's Files.
  await expect(page.getByTestId("draft-row")).toHaveCount(0)
  await noOverflow(page)
  await accessible(page)

  // A preview opens on demand, under its row, and folds again.
  const preview = page.getByRole("button", { name: "Preview App Model" })
  await preview.click()
  await expect(page.locator(".lib-preview").first()).toBeVisible()
  await expect(page.getByRole("button", { name: "Hide the preview of App Model" })).toHaveAttribute(
    "aria-expanded",
    "true",
  )
  await noOverflow(page)
  await accessible(page)
  await page.getByRole("button", { name: "Hide the preview of App Model" }).click()
  await expect(page.locator(".lib-preview")).toHaveCount(0)

  // A row's menu: the lifecycle actions, and Escape closes it.
  await page.getByRole("button", { name: "Actions for Website" }).click()
  const menu = page.getByRole("menu")
  await expect(menu.getByRole("menuitem", { name: "Rename…" })).toBeVisible()
  await expect(menu.getByRole("menuitem", { name: "Archive" })).toBeVisible()
  await expect(menu.getByRole("menuitem", { name: "Delete…" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)

  const views = page.locator(".lib-views")
  await views.getByRole("button", { name: /^Archived/ }).click()
  await expect(page.getByTestId("artifacts-nothing")).toHaveText("Nothing archived")
  await views.getByRole("button", { name: "Active", exact: true }).click()

  await page.getByLabel("Find an artifact").fill("checkout")
  await expect(groups).toHaveCount(1)
  await expect(page.getByTestId("library-row")).toHaveCount(1)
  await noOverflow(page)
})

test("a lasting artifact opens, clicks through like the App Model and follows its own links", async ({
  page,
}) => {
  await page.goto("/app-demo/#/artifacts")
  await appModel(page).click()
  await expect(page.getByTestId("artifact-header")).toBeVisible()
  await expect(page.getByTestId("artifact-name")).toHaveText("App Model")
  await expect(page.getByTestId("open-claude-design")).toHaveCount(0)
  await expectOpenPage(page, "Home", "1 of 3")
  await pagePicker(page).click()
  await expect(pageRows(page)).toHaveCount(3)
  await expect(pageRows(page).first()).toHaveAttribute("aria-checked", "true")
  await page.keyboard.press("Escape")

  await actualSize(page)
  const frame = page.frameLocator("iframe.dg-frame")
  await expect(page.locator("iframe.dg-frame")).toHaveAttribute("sandbox", "allow-scripts")
  await expect(frame.locator("#n")).toHaveText("0")
  await frame.locator("#plus").click()
  await frame.locator("#plus").click()
  await expect(frame.locator("#n")).toHaveText("2")
  await frame.locator("#mode").click()
  await expect(frame.locator("#mode")).toHaveText("Notifications on")
  // A link inside the artifact switches the page in the picker.
  await frame.getByRole("link", { name: "Settings" }).click()
  await expectOpenPage(page, "Settings", "2 of 3")
  await expect(frame.locator("h1")).toHaveText("Settings")
  await accessible(page)
  // The way back brings the Library with focus on the row it opened; a small window has only the arrow.
  const crumb = page
    .getByRole("navigation", { name: "Where this artifact is" })
    .getByRole("button", { name: "Artifacts" })
  const small = (page.viewportSize()?.width ?? 0) <= 1180
  await (small ? page.getByRole("button", { name: "Back to Artifacts" }) : crumb).click()
  await expect(page.getByTestId("artifacts-page")).toBeVisible()
  await expect(appModel(page)).toBeFocused()
})

test("its sidebar names who changes it and what changed", async ({ page }, info) => {
  await page.goto("/app-demo/#/artifacts")
  await appModel(page).click()
  await expect(page.getByTestId("artifact-header")).toBeVisible()
  const side = page.getByTestId("artifact-side")
  const showDetails = page.getByRole("button", {
    name: "Show artifact sidebar",
    exact: true,
  })
  if (await showDetails.isVisible()) await showDetails.click()
  await expect(side).toBeVisible()
  await side.getByRole("tab", { name: "Files", exact: true }).click()
  const expandTasks = page.getByRole("button", {
    name: /^(Show|Expand) the task list/,
  })
  if (await expandTasks.isVisible()) await expandTasks.click()
  await expect(
    page.getByRole("button", { name: "Report a bug or suggest an improvement", exact: true }),
  ).toHaveAttribute("title", "Report a bug or suggest an improvement")
  if (!(await side.isVisible())) await showDetails.click()
  await expect(side).toBeVisible()
  await side.getByRole("tab", { name: "Files", exact: true }).click()
  await expect(page.getByTestId("being-changed")).toContainText("2 tasks")
  await expect(
    page.getByTestId("being-changed").getByRole("button", { name: "Open draft sso-settings" }),
  ).toBeVisible()
  await expect(
    page.getByTestId("being-changed").getByRole("button", { name: "Open draft tokens-app" }),
  ).toBeVisible()
  await expect(page.getByTestId("artifact-changes").getByTestId("artifact-change")).toHaveCount(3)
  await expect(page.getByTestId("artifact-changes")).toContainText("Rate-limit the export API")
  await accessible(page)
  await page.screenshot({ path: info.outputPath("feedback-report-copy.png") })
})

test("the page sits as a framed card on a dotted canvas, with the canvas below it instead of a white band", async ({
  page,
}, info) => {
  await page.goto("/app-demo/#/artifacts")
  await appModel(page).click()
  await expect(page.getByTestId("artifact-header")).toBeVisible()
  const canvas = page.getByTestId("artifact-canvas")
  await expect(page.locator("iframe.dg-frame")).toBeVisible()
  // The Agent sidebar is open: the bare band used to show under a short page at Fit.
  const side = page.getByTestId("artifact-side")
  if (!(await side.isVisible())) {
    await page.getByRole("button", { name: /^Show artifact sidebar/ }).click()
    await expect(side).toBeVisible()
  }
  const look = await canvas.evaluate((el) => {
    const probe = document.createElement("i")
    probe.style.background = "var(--ql-bg-sunken)"
    document.body.append(probe)
    const sunken = getComputedStyle(probe).backgroundColor
    probe.remove()
    const style = getComputedStyle(el)
    const card = getComputedStyle(el.querySelector(".dg-stage") as Element)
    return {
      sunken,
      ground: style.backgroundColor,
      dots: style.backgroundImage,
      pad: style.paddingLeft,
      radius: card.borderTopLeftRadius,
      shadow: card.boxShadow,
    }
  })
  expect(look.ground).toBe(look.sunken)
  expect(look.dots).toContain("radial-gradient")
  expect(look.pad).toBe("24px")
  expect(look.radius).toBe("10px")
  expect(look.shadow).not.toBe("none")
  const boxes = () =>
    canvas.evaluate((el) => {
      const stage = el.querySelector(".dg-stage")
      if (!stage) throw new Error("The artifact card is not drawn")
      return {
        room: el.getBoundingClientRect().toJSON(),
        card: stage.getBoundingClientRect().toJSON(),
        inner: el.clientWidth,
      }
    })
  // Measure Fit and its margins together while the sidebar resize settles.
  await expect
    .poll(
      async () => {
        const { room, card, inner } = await boxes()
        return (
          Math.abs(card.width - (inner - 48)) <= 1.5 &&
          card.x - room.x >= 23 &&
          card.y - room.y >= 23 &&
          room.x + room.width - (card.x + card.width) >= 23
        )
      },
      { message: "Fit keeps the card inside its 24px canvas margins" },
    )
    .toBe(true)
  // A short page: the dotted canvas shows below the card, not a white band, and the card stays centred.
  await canvas.focus()
  await expect
    .poll(async () => {
      // Opening the sidebar can shrink the canvas after the first Fit measurement.
      // A manually zoomed page may then be short enough but still scroll horizontally.
      const { room, card, inner } = await boxes()
      const fits = card.width <= inner - 48 + 1.5 && card.bottom + 40 < room.bottom
      if (!fits) await page.keyboard.press("-")
      return fits
    })
    .toBe(true)
  await expect
    .poll(
      async () => {
        const { room, card } = await boxes()
        return Math.abs(card.x - room.x - (room.x + room.width - card.x - card.width))
      },
      { message: "the card is centred" },
    )
    .toBeLessThanOrEqual(1.5)
  await info.attach("artifact-canvas-card", {
    body: await page.screenshot(),
    contentType: "image/png",
  })
})
