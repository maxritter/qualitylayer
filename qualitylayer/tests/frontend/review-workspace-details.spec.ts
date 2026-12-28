import { expect, test } from "./fixtures.ts"
import { animationsSettled, openMoment } from "./task-helpers.ts"

// The demo diff's first two files: the gateway middleware an existing file changed in place, and the new window.ts.
const FIRST = "services/gateway/src/middleware.ts"
const NEW_FILE = "services/aggregator/src/window.ts"
const RISKY = "services/gateway/src/meter.ts"

async function openWorkspace(page: import("@playwright/test").Page) {
  await openMoment(page, "verify")
  await page.getByTestId("code-tab").click()
  const workspace = page.getByRole("region", { name: "Review the code" })
  await expect(workspace).toBeVisible()
  return workspace
}

const headerOf = (workspace: import("@playwright/test").Locator, path: string) =>
  workspace.locator(".rw-fh").filter({ has: workspace.page().locator(`.rw-path[title="${path}"]`) })

test("review workspace: each file says why it changed and carries its tags", async ({
  page,
}, info) => {
  const workspace = await openWorkspace(page)
  const first = headerOf(workspace, FIRST)
  await expect(first).toBeVisible()
  // The work that wrote the file, in its own words and without its number, under the file's own line.
  await expect(first.locator(".rw-fwhy")).toContainText("Why it changed")
  await expect(first.locator(".rw-fwhy code")).toHaveCount(0)
  await expect(first.locator(".rw-fwhy")).toContainText("Count a request at the gateway")
  // A file the card changed in place carries no tag; the one it added is tagged new.
  await expect(first.locator(".rw-tag")).toHaveCount(0)
  const added = headerOf(workspace, NEW_FILE)
  await expect(added.locator(".rw-fwhy code")).toHaveCount(0)
  await expect(added.locator(".rw-fwhy")).toContainText("Add up usage every five minutes")
  await expect(added.locator(".rw-tag")).toHaveText(["new"])

  // meter.ts sits in the step the Plan called risky: no page labels anything risky, so its header
  // carries only why it changed.
  const tree = workspace.getByRole("navigation", { name: "Changed files" })
  // The tree stays beside the diff at every width (a window under 1100 px keeps it at 30 %).
  await expect(tree).toBeVisible()
  await tree.locator(`.rw-file-go[title="${RISKY}"]`).click()
  const risky = headerOf(workspace, RISKY)
  await expect(risky).toBeVisible()
  await expect(risky.locator(".rw-fwhy code")).toHaveCount(0)
  await expect(risky.locator(".rw-tag")).toHaveCount(0)
  await expect(risky).not.toContainText("risky")

  // Nothing in the header runs past its box: the path gives way, the controls stay.
  const overflow = await risky.evaluate((el) => el.scrollWidth - el.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
  const controls = risky.getByRole("checkbox", { name: "Viewed" })
  await expect(controls).toBeVisible()
  await animationsSettled(page)
  await page.screenshot({
    path: `/tmp/ql-rw-details/header-${info.project.name}.png`,
  })
})

test("review workspace: the file list ends with what it folds, and Show draws it", async ({
  page,
}, info) => {
  const workspace = await openWorkspace(page)
  const tree = workspace.getByRole("navigation", { name: "Changed files" })
  const foot = tree.locator(".rw-tf2")
  await expect(foot).toContainText("3 generated files folded")
  await expect(foot).toContainText("The task's documents are not shown")
  // The footer is pinned to the bottom of the list, in view without scrolling the list.
  const [treeBox, footBox] = await Promise.all([tree.boundingBox(), foot.boundingBox()])
  expect((footBox?.y ?? 0) + (footBox?.height ?? 0)).toBeLessThanOrEqual(
    (treeBox?.y ?? 0) + (treeBox?.height ?? 0) + 1,
  )
  await expect(tree.locator('.rw-file-go[title^="docs/plans/"]')).toHaveCount(0)
  await expect(tree.locator('.rw-file-go[title*="/generated/"]')).toHaveCount(0)

  await foot.getByRole("button", { name: "Show generated files" }).click()
  await expect(tree.locator('.rw-file-go[title*="/generated/"]')).toHaveCount(3)
  await expect(foot).toContainText("3 generated files shown")
  await foot.getByRole("button", { name: "Show documents" }).click()
  await expect(tree.locator('.rw-file-go[title^="docs/plans/usage-based-billing/"]')).toHaveCount(3)
  await expect(tree.locator(".rw-gh").filter({ hasText: "The task's documents" })).toBeVisible()
  await animationsSettled(page)
  await page.screenshot({ path: `/tmp/ql-rw-details/footer-${info.project.name}.png` })

  await foot.getByRole("button", { name: "Hide generated files" }).click()
  await foot.getByRole("button", { name: "Hide documents" }).click()
  await expect(tree.locator('.rw-file-go[title^="docs/plans/"]')).toHaveCount(0)
  await expect(tree.locator('.rw-file-go[title*="/generated/"]')).toHaveCount(0)
})

test("review workspace: the last file of a step can be reached in the change flow", async ({
  page,
}) => {
  const workspace = await openWorkspace(page)
  await page.getByTestId("code-view").click()
  await page.getByRole("menuitemcheckbox", { name: "Change flow" }).click()
  const pane = workspace.getByTestId("review-diagrams-pane")
  await expect(pane.getByTestId("slice-flow-detail")).toBeVisible()
  await pane.hover()
  await page.mouse.wheel(0, 4000)
  const left = () =>
    pane.evaluate((el) => {
      const end = document.querySelector(".rw")?.getBoundingClientRect().bottom ?? 0
      const detail = el.querySelector('[data-testid="slice-flow-detail"]')
      return Math.round((detail?.getBoundingClientRect().bottom ?? 9999) - end)
    })
  await expect.poll(left).toBeLessThanOrEqual(0)
})

test("code review applies the saved syntax palette to highlighted tokens", async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== window.top) return
    const custom = {
      format: "qualitylayer-theme",
      version: 1,
      name: "Syntax",
      mode: "dark",
      background: "#161923",
      foreground: "#d8dee8",
      accent: "#accdff",
      keyword: "#fdb5da",
      string: "#b7e7aa",
      comment: "#b1b8c5",
    }
    localStorage.setItem(
      "qualitylayer-palettes-v1",
      JSON.stringify({ custom: [custom], dark: "Syntax", light: "Daylight" }),
    )
    localStorage.setItem("qualitylayer-demo-settings", JSON.stringify({ theme: "dark" }))
  })
  await page.emulateMedia({ colorScheme: "dark" })
  const workspace = await openWorkspace(page)
  const highlighted = workspace.locator("[data-line] span")
  await expect
    .poll(async () =>
      highlighted.evaluateAll((nodes) => [
        ...new Set(nodes.map((el) => getComputedStyle(el).color)),
      ]),
    )
    .toContain("rgb(253, 181, 218)")
})
