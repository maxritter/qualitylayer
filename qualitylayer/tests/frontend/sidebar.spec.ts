// The sidebar in the real App on the demo, at 1440 and 1024 px wide in both themes: the Search row opens
// ⌘K, detailed rows say when a task changed and where it stands, long names keep an ellipsis and their
// full title, and the Plan limits block opens a popover that sits wholly inside the window.

import type { Locator, Page } from "@playwright/test"
import { accessible, expect, test } from "./fixtures.ts"

const SIZES = [
  [1440, 900],
  [1024, 720],
] as const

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

async function open(
  page: Page,
  width: number,
  height: number,
  scheme: "light" | "dark",
  query = "",
) {
  await page.setViewportSize({ width, height })
  await page.emulateMedia({ colorScheme: scheme })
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

for (const [width, height] of SIZES)
  for (const scheme of ["light", "dark"] as const) {
    test(`Detailed rows at ${width}px, ${scheme}: the age, the unread dot, the branch and the agent, nothing clipped`, async ({
      page,
    }, info) => {
      await open(page, width, height, scheme)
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
        path: info.outputPath(`rows-${width}-${scheme}.png`),
        clip: { x: 0, y: 0, width: 330, height },
      })
    })

    test(`Long names at ${width}px, ${scheme}: cut with an ellipsis, the whole name in the tooltip`, async ({
      page,
    }) => {
      await open(page, width, height, scheme, "?state=long")
      const rows = page.getByTestId("sidebar").getByTestId("task-item")
      const long = rows.filter({ hasText: "Migrate the invoicing and proration services" })
      await expect(long).toBeVisible()
      // The whole name is the row's accessible name and its tooltip.
      await expect(long).toHaveAttribute(
        "aria-label",
        /Migrate the invoicing and proration services.*without downtime/,
      )
      await long.hover()
      await expect(page.getByRole("tooltip")).toContainText(/without downtime for enterprise/)
      const title = long.locator(".title")
      expect(await title.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true)
      expect(await title.evaluate((node) => getComputedStyle(node).textOverflow)).toBe("ellipsis")
      expect(await strays(rows), "every row holds its parts").toEqual([])
    })

    test(`Plan limits at ${width}px, ${scheme}: the block, the popover inside the window, the keyboard`, async ({
      page,
    }, info) => {
      await open(page, width, height, scheme)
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
        Math.abs(
          (me?.y ?? 0) + (me?.height ?? 0) / 2 - ((strip?.y ?? 0) + (strip?.height ?? 0) / 2),
        ),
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
      await page.screenshot({ path: info.outputPath(`limits-${width}-${scheme}.png`) })
      await page.keyboard.press("Escape")
      await expect(popover).toBeHidden()
      await expect(block).toBeFocused()
    })
  }

test("the Search row opens the command box; ⌘K and Esc work as they do everywhere", async ({
  page,
}) => {
  await open(page, 1440, 900, "light")
  const row = page.getByTestId("search-row")
  await expect(row).toHaveText(/Search/)
  await expect(row).toHaveAccessibleName(
    /^Search tasks, projects, files and actions · (⌘K|Ctrl\+K)$/,
  )
  await row.click()
  const box = page.getByRole("dialog")
  await expect(box).toBeVisible()
  await expect(page.getByRole("combobox", { name: "Search or jump" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(box).toBeHidden()
  await page.keyboard.press("ControlOrMeta+K")
  await expect(box).toBeVisible()
})

test("the Plan limits block is not there while no agent reports limits", async ({ page }) => {
  await open(page, 1440, 900, "light", "?limits=none")
  await expect(page.getByTestId("sidebar").getByTestId("account")).toBeVisible()
  await page.waitForTimeout(400)
  await expect(page.getByTestId("usage-foot")).toHaveCount(0)
})

for (const [width, height] of SIZES)
  for (const scheme of ["light", "dark"] as const)
    for (const state of ["failed", "api-key", "stress"] as const) {
      test(`Plan limits popover, ${state} at ${width}px, ${scheme}: rows hold their parts and nothing wraps`, async ({
        page,
      }, info) => {
        await open(page, width, height, scheme, `?limits=${state}`)
        await page.getByTestId("usage-foot").click()
        const popover = page.getByTestId("plan-limits-popover")
        await expect(popover).toBeVisible()
        await expect(popover).toBeInViewport({ ratio: 1 })
        expect(await popoverStrays(popover), "the popover holds its parts").toEqual([])
        // The popover is the compact quick look: a row for each agent with a reading, and one line
        // that counts the agents whose quota is unavailable (its tooltip names why).
        const quick = popover.getByTestId("usage-quick-look")
        const rows = quick.locator(".q-usage-quick-agent")
        if (state === "failed") {
          await expect(rows).toHaveCount(3)
          await expect(rows.filter({ hasText: "Claude Code" })).toHaveCount(0)
          const gone = quick.getByText("1 quota unavailable")
          await expect(gone).toBeVisible()
          await expect(gone).toHaveAttribute(
            "title",
            "Claude Code: Claude Code didn't answer its /usage command",
          )
          // Nothing is known of Claude Code: the strip says so, and the header claims no reading time.
          const cell = page.getByTestId("plan-limit-unknown")
          await expect(cell).toHaveText("unknown")
          await expect(cell.locator(".q-limmini-bar")).toHaveCount(0)
          await expect(popover.locator(".q-limpop-h")).toHaveText("Plan limits")
        }
        if (state === "api-key") {
          // An API key has no plan limits: no row and no "unavailable" line, a key in the strip.
          await expect(rows).toHaveCount(3)
          await expect(rows.filter({ hasText: "Claude Code" })).toHaveCount(0)
          await expect(quick.getByText(/quota(s)? unavailable/)).toHaveCount(0)
          const cell = page.getByTestId("plan-limit-unknown")
          await expect(cell).toHaveAttribute("title", "Claude Code · API key · no plan limits")
          await expect(cell.locator("svg")).toHaveCount(2)
          await expect(popover.locator(".q-limpop-h")).toContainText("checked 1 min ago")
        }
        if (state === "stress") {
          await expect(rows).toHaveCount(3)
          await expect(rows.filter({ hasText: "Codex" })).toHaveCount(0)
          const gone = quick.getByText("1 quota unavailable")
          await expect(gone).toBeVisible()
          await expect(gone).toHaveAttribute(
            "title",
            "Codex: No Codex session has reported plan limits yet.",
          )
          // Codex was never read: the strip shows no meter for it until it has a value.
          await expect(page.getByTestId("plan-limit-unknown")).toHaveCount(0)
          // Claude Code's tightest window is the used-up week, shown whole.
          await expect(rows.nth(0).locator("b")).toHaveText("100 % used")
          await expect(rows.nth(1).locator("b")).toHaveText("41 % used")
          await expect(rows.nth(2).locator("b")).toHaveText("38 % used")
        }
        await accessible(page)
        await page.screenshot({
          path: info.outputPath(`limits-${state}-${width}-${scheme}.png`),
        })
      })
    }

/** The WCAG contrast of an element's text against the first opaque background behind it. */
async function textContrast(node: Locator): Promise<number> {
  return node.evaluate((el) => {
    const toRgb = (css: string): [number, number, number, number] => {
      const c = document.createElement("canvas")
      c.width = c.height = 1
      const g = c.getContext("2d", { willReadFrequently: true })
      if (!g) return [0, 0, 0, 0]
      g.clearRect(0, 0, 1, 1)
      g.fillStyle = css
      g.fillRect(0, 0, 1, 1)
      const [r = 0, gr = 0, b = 0, a = 0] = g.getImageData(0, 0, 1, 1).data
      return [r, gr, b, a / 255]
    }
    const lum = ([r, g, b]: number[]) => {
      const f = (v = 0) => {
        const x = v / 255
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
    }
    let bg: [number, number, number, number] = [255, 255, 255, 1]
    for (let up: Element | null = el; up; up = up.parentElement) {
      const c = toRgb(getComputedStyle(up).backgroundColor)
      if (c[3] > 0.95) {
        bg = c
        break
      }
    }
    const fg = toRgb(getComputedStyle(el).color)
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a)
    return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05)
  })
}

for (const [width, height] of SIZES)
  for (const scheme of ["light", "dark"] as const)
    test(`"on credits" is readable at ${width}px, ${scheme}: the popover line reaches 4.5:1`, async ({
      page,
    }, info) => {
      await open(page, width, height, scheme, "?limits=credits")
      // The strip shows the first two agents; Codex, third, says "credits" in the popover line.
      await page.getByTestId("usage-foot").click()
      // The quick look names it in the row's figure: "credits" where Codex would say "100 % used".
      const line = page
        .getByTestId("plan-limits-popover")
        .getByTestId("usage-quick-look")
        .locator(".q-usage-quick-agent b", { hasText: "credits" })
      await expect(line).toBeVisible()
      expect(await textContrast(line), "the popover's line").toBeGreaterThan(4.5)
      await page.screenshot({ path: info.outputPath(`limits-credits-${width}-${scheme}.png`) })
    })

test("the View menu's Show choices end with their count and the check", async ({ page }) => {
  await open(page, 1440, 900, "light")
  await page.getByTestId("sidebar").getByRole("button", { name: "View options" }).click()
  const all = page.getByRole("radio", { name: /^All open/ })
  const [label, count, check] = await Promise.all(
    [".vm-label", ".vm-count", ".vm-check"].map((part) => all.locator(part).boundingBox()),
  )
  expect(label && count && check).toBeTruthy()
  expect((label?.x ?? 0) + (label?.width ?? 0)).toBeLessThanOrEqual((count?.x ?? 0) + 1)
  expect((count?.x ?? 0) + (count?.width ?? 0)).toBeLessThanOrEqual((check?.x ?? 0) + 1)
  await expect(all.locator(".vm-check svg")).toBeVisible()
})

test("Two lines drops the third line and One line drops the age too; both stay in the View menu", async ({
  page,
}) => {
  await open(page, 1440, 900, "light")
  const side = page.getByTestId("sidebar")
  await side.getByRole("button", { name: "View options" }).click()
  await page.getByRole("radio", { name: "Two lines" }).click()
  await expect(side.getByTestId("task-item-meta")).toHaveCount(0)
  await expect(side.getByTestId("task-item-step")).toHaveCount(0)
  await expect(side.getByTestId("task-item-age").first()).toBeVisible()
  await expect(side.getByTestId("task-item-sub").first()).toBeVisible()
  await page.getByRole("radio", { name: "One line" }).click()
  await expect(side.getByTestId("task-item-sub")).toHaveCount(0)
  await expect(side.getByTestId("task-item-age")).toHaveCount(0)
  await page.getByRole("radio", { name: "Detailed" }).click()
  await expect(side.getByTestId("task-item-age").first()).toBeVisible()
  await expect(side.getByTestId("task-item-meta").first()).toBeVisible()
})
