// The sidebar in the real App on the demo: detailed rows say when a task changed and where it stands, and the Plan limits block opens a popover that sits wholly inside the window.

import type { Locator, Page } from "@playwright/test"
import { accessible, expect, test } from "./fixtures.ts"

/** What a popover's parts do that it does not hold: a part outside it, a cut text, or a one-line label that wrapped. */
async function popoverStrays(popover: Locator): Promise<string[]> {
  return popover.evaluate((root) => {
    const box = root.getBoundingClientRect()
    const oneLine =
      ".q-usage-quick-agent > span, .q-usage-quick-agent b, .q-usage-quick-total > span, .q-usage-quick-total b, .q-limpop-h > *, .q-link"
    return [root, ...root.querySelectorAll<HTMLElement>("*")].flatMap((node) => {
      const rect = node.getBoundingClientRect()
      const found: string[] = []
      if (
        rect.width > 0 &&
        (rect.left < box.left - 1 || rect.right > box.right + 1 || rect.bottom > box.bottom + 1)
      )
        found.push(`${node.className || node.tagName} leaves the popover`)
      if (
        node instanceof HTMLElement &&
        getComputedStyle(node).overflowX !== "visible" &&
        node.scrollWidth > node.clientWidth + 1 &&
        node.getAttribute("aria-hidden") !== "true" &&
        // A long window name ends in an ellipsis and says itself in full in its title.
        (node.getAttribute("title") ?? "") !== (node.textContent ?? "").trim()
      )
        found.push(`${(node.textContent ?? "").trim().slice(0, 40)} is cut`)
      if (node.matches(oneLine) && (node.textContent ?? "").trim() !== "") {
        const line = Number.parseFloat(getComputedStyle(node).lineHeight) || 16
        if (rect.height > line * 1.5)
          found.push(`${(node.textContent ?? "").trim().slice(0, 40)} wraps`)
      }
      return found
    })
  })
}

async function open(page: Page, query = "") {
  await page.setViewportSize({ width: 1024, height: 720 })
  await page.goto(`/app-demo/${query}`)
  await expect(page.getByTestId("sidebar").getByTestId("task-item").first()).toBeVisible()
}

/**
 * What a row's parts do that its box does not hold: a part outside it, or a cut text that the row does not say in
 * full. A row says itself in full in its accessible name, which is also its tooltip's text.
 */
async function strays(rows: Locator): Promise<string[]> {
  return rows.evaluateAll((all) =>
    all.flatMap((row) => {
      const box = row.getBoundingClientRect()
      const name = row.querySelector(".title")?.textContent ?? "a row"
      const described = row.getAttribute("aria-label") ?? ""
      const found: string[] = []
      if (row.scrollWidth > row.clientWidth + 1) found.push(`${name}: the row scrolls sideways`)
      for (const part of row.querySelectorAll<HTMLElement>("*")) {
        const rect = part.getBoundingClientRect()
        if (rect.width === 0) continue
        if (rect.left < box.left - 1 || rect.right > box.right + 1)
          found.push(`${name}: ${part.className || part.tagName} leaves the row`)
        const cut =
          getComputedStyle(part).overflowX === "hidden" && part.scrollWidth > part.clientWidth + 1
        const said = part.textContent?.trim() ?? ""
        const titled = part.closest("[title]")?.getAttribute("title") ?? ""
        if (cut && !titled.includes(said) && !described.includes(said))
          found.push(
            `${name}: "${said.slice(0, 30)}" is cut without its full text in the row's name`,
          )
      }
      return found
    }),
  )
}

test("Detailed rows: the age, the unread dot, the branch and the agent, nothing clipped", async ({
  page,
}, info) => {
  await open(page)
  const side = page.getByTestId("sidebar")
  const rows = side.getByTestId("task-item")
  const webhook = rows.filter({ hasText: "Webhook retries" })
  await expect(webhook.getByTestId("task-item-age")).toBeVisible()
  await expect(webhook.getByTestId("task-item-unread")).toBeVisible()
  await expect(webhook.getByTestId("task-item-branch")).toHaveText("webhook-retries")
  await expect(webhook.locator('[data-agent-mark="claude-code"]')).toBeVisible()
  await expect(side.getByTestId("task-item-unread")).toHaveCount(2)
  // A task approved with its pull request open stands with the finished tasks, in each project's
  // past fold; open the folds to see its checks: running, and failing but left for now.
  for (const fold of await side.getByTestId("project-past-fold").all())
    if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click()
  const previews = rows.filter({ hasText: "Cache invoice previews" })
  await expect(previews.getByTestId("task-item-pr")).toHaveAccessibleName(
    "Pull request #419 · checks running",
  )
  await expect(previews.locator(".tm-dot")).toBeVisible()
  const header = rows.filter({ hasText: "Send Retry-After on refusals" })
  await expect(header.getByTestId("task-item-pr")).toHaveAccessibleName(
    "Pull request #428 · a check failed",
  )
  await expect(header.locator(".tm-pr.fail svg").last()).toBeVisible()
  // A task the agent has not started has no branch yet: its third line is the agent's mark alone.
  const queue = rows.filter({ hasText: "Queue migration" })
  await expect(queue.getByTestId("task-item-branch")).toHaveCount(0)
  expect(await strays(rows), "every row holds its parts").toEqual([])
  await accessible(page)
  await page.screenshot({
    path: info.outputPath(`rows.png`),
    clip: { x: 0, y: 0, width: 330, height: 720 },
  })
})

test("Plan limits: the block, the popover inside the window, the keyboard", async ({
  page,
}, info) => {
  await open(page)
  const block = page.getByTestId("usage-foot")
  await expect(block).toBeVisible()
  await expect(block).toHaveAccessibleName(
    "Plan limits: Claude Code 58 % used this week, Antigravity 41 % used this week",
  )
  await expect(block).toBeInViewport({ ratio: 1 })
  // The foot's first row is the avatar beside the Plan limits strip; the icon row is under both.
  const [me, strip, icons] = await Promise.all([
    page.getByTestId("account").boundingBox(),
    block.boundingBox(),
    page.getByTestId("sidebar").getByRole("button", { name: "Settings" }).boundingBox(),
  ])
  expect((me?.x ?? 0) + (me?.width ?? 0)).toBeLessThanOrEqual((strip?.x ?? 0) + 1)
  expect(
    Math.abs((me?.y ?? 0) + (me?.height ?? 0) / 2 - ((strip?.y ?? 0) + (strip?.height ?? 0) / 2)),
  ).toBeLessThanOrEqual(8)
  expect((strip?.y ?? 0) + (strip?.height ?? 0)).toBeLessThanOrEqual((icons?.y ?? 0) + 1)
  const faces = page.getByTestId("plan-limit-face")
  await expect(faces).toHaveCount(2)
  for (const face of await faces.all()) {
    const mark = face.locator("svg").first()
    const n = face.locator(".q-limmini-n")
    expect(
      await n.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      "the % is whole",
    ).toBe(true)
    await expect(mark).toBeVisible()
  }

  // The keyboard opens it, Esc closes it and the focus comes back to the block.
  await block.focus()
  await page.keyboard.press("Enter")
  const popover = page.getByTestId("plan-limits-popover")
  await expect(popover).toBeVisible()
  await expect(block).toHaveAttribute("aria-expanded", "true")
  await expect(popover).toBeInViewport({ ratio: 1 })
  // It opens upward from the strip and stays clear of it.
  const [pop, anchor] = await Promise.all([popover.boundingBox(), block.boundingBox()])
  expect((pop?.y ?? 0) + (pop?.height ?? 0)).toBeLessThanOrEqual(anchor?.y ?? 0)
  // The popover is the compact quick look (App Model: Settings › Usage): one row per agent that
  // reports, its tightest window and what that window has used.
  await expect(popover.getByText("checked 1 min ago")).toBeVisible()
  const quick = popover.getByTestId("usage-quick-look").locator(".q-usage-quick-agent")
  await expect(quick).toHaveCount(3)
  await expect(quick.nth(0)).toContainText("Claude Code")
  await expect(quick.nth(0).locator("b")).toHaveText("58 % used")
  await expect(quick.nth(1)).toContainText("Antigravity")
  await expect(quick.nth(1).locator("b")).toHaveText("41 % used")
  await expect(quick.nth(2)).toContainText("Codex")
  await expect(quick.nth(2).locator("b")).toHaveText("82 % used")
  // The fourth reading folds into one line that points to Usage.
  await expect(popover.locator("p")).toHaveText(/1 more quota.* in Usage/)
  await expect(popover.getByRole("button", { name: "4 sessions running" })).toBeVisible()
  // Nothing in the popover is cut or leaves it.
  const cut = await popoverStrays(popover)
  expect(cut, "the popover holds its parts").toEqual([])
  await accessible(page)
  await page.screenshot({ path: info.outputPath(`limits.png`) })
  await page.keyboard.press("Escape")
  await expect(popover).toBeHidden()
  await expect(block).toBeFocused()
})
