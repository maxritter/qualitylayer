// ⌘K in the browser: every row and the popup hold long project and task names at both desktop
// widths in both themes (no clipping, no sideways scroll, the cut text keeps its full title), the
// keys work, and axe finds nothing in the open box.

import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"
import { accessibleWithin, openMoment } from "./task-helpers.ts"

type Fit = string[]

test("installed App navigation shortcuts retain Search project keys and the selected rail place", async ({
  page,
}) => {
  await page.goto("/app-demo/?moment=verify&in=app#/task/demo")
  const shell = page.getByTestId("shell")
  const task = page.getByTestId("task-view")
  await expect(task).toBeVisible()
  const nav = await shell.getAttribute("data-nav")
  await page.keyboard.press("ControlOrMeta+b")
  await expect(shell).toHaveAttribute("data-nav", nav === "open" ? "closed" : "open")
  await page.keyboard.press("ControlOrMeta+b")
  await expect(shell).toHaveAttribute("data-nav", nav ?? "closed")
  if (nav === "open") await page.keyboard.press("ControlOrMeta+b")
  const expand = page.getByTestId("rail-expand")
  await expect(expand).toBeVisible()
  await expand.hover()
  await expect(page.getByRole("tooltip")).toContainText(/⌘B|Ctrl\+B/)
  await page.mouse.move(700, 400)
  const right = await task.getAttribute("data-rail")
  await page.keyboard.press("ControlOrMeta+j")
  await expect(task).toHaveAttribute("data-rail", right === "open" ? "closed" : "open")
  await page.keyboard.press("ControlOrMeta+j")
  await expect(task).toHaveAttribute("data-rail", right ?? "closed")
  await page.keyboard.press("ControlOrMeta+1")
  await expect(page.getByTestId("home")).toBeVisible()
  await expect(page.getByTestId("rail-home")).toHaveAttribute("aria-current", "page")
  await page.keyboard.press("ControlOrMeta+3")
  await expect(page.getByTestId("artifacts-page")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+,")
  await expect(page.getByTestId("settings")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+k")
  await expect(page.getByTestId("command-box")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+1")
  await expect(page.getByTestId("command-box")).toHaveCount(0)
  await page.keyboard.press("ControlOrMeta+1")
  await expect(page.getByTestId("home")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+b")
  await expect(shell).toHaveAttribute("data-nav", "open")
  await expect(page.getByTestId("filter-note")).toContainText("acme/payments")
})

/** What does not fit in the open box: the popup in the window, then each row in its list. */
async function misfits(page: Page): Promise<Fit> {
  return page.evaluate(() => {
    const problems: string[] = []
    const popup = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')
    const list = document.querySelector<HTMLElement>(".q-cmd-list")
    const foot = document.querySelector<HTMLElement>(".q-cmd-foot")
    if (popup === null || list === null || foot === null) return ["the box is not open"]
    const within = (inner: DOMRect, outer: DOMRect, slack = 1) =>
      inner.left >= outer.left - slack &&
      inner.right <= outer.right + slack &&
      inner.top >= outer.top - slack &&
      inner.bottom <= outer.bottom + slack
    const window_ = new DOMRect(0, 0, innerWidth, innerHeight)
    if (!within(popup.getBoundingClientRect(), window_, 0))
      problems.push("the popup leaves the window")
    if (list.scrollWidth > list.clientWidth) problems.push("the list scrolls sideways")
    if (!within(foot.getBoundingClientRect(), popup.getBoundingClientRect()))
      problems.push("the footer leaves the popup")
    for (const row of list.querySelectorAll<HTMLElement>('[role="option"]')) {
      row.scrollIntoView({ block: "nearest" })
      const name = (row.querySelector(".q-cmd-label")?.textContent ?? "").slice(0, 40)
      const box = row.getBoundingClientRect()
      if (!within(box, list.getBoundingClientRect()))
        problems.push(`${name}: the row leaves the list`)
      if (row.scrollWidth > row.clientWidth + 1) problems.push(`${name}: the row overflows`)
      const main = row.querySelector<HTMLElement>(".q-cmd-main")
      const end = row.querySelector<HTMLElement>(".q-cmd-end")
      const lead = row.querySelector<HTMLElement>(".q-cmd-lead")
      for (const part of [main, end, lead]) {
        if (part !== null && !within(part.getBoundingClientRect(), box))
          problems.push(`${name}: ${part.className} leaves the row`)
      }
      if (
        main !== null &&
        end !== null &&
        main.getBoundingClientRect().right > end.getBoundingClientRect().left + 1
      )
        problems.push(`${name}: the label runs into the end`)
      for (const text of row.querySelectorAll<HTMLElement>(".q-cmd-label, .q-cmd-sub")) {
        if (text.scrollHeight > text.clientHeight + 1) problems.push(`${name}: a line wraps`)
        const cut = text.scrollWidth > text.clientWidth
        const full = text.textContent ?? ""
        if (cut && !(row.getAttribute("title") ?? "").includes(full))
          problems.push(`${name}: cut text without its full title`)
        if (cut && getComputedStyle(text).textOverflow !== "ellipsis")
          problems.push(`${name}: cut text without an ellipsis`)
      }
    }
    list.scrollTop = 0
    return problems
  })
}

const SIZES = [
  { width: 1440, height: 900 },
  { width: 1024, height: 720 },
]

for (const { width, height } of SIZES) {
  for (const theme of ["light", "dark"] as const) {
    test(`⌘K holds long names at ${width} in ${theme}`, async ({ page }, info) => {
      test.skip(info.project.name !== "desktop-light", "the sizes and themes are set below")
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: theme })
      await page.goto("/app-demo/?state=long")
      await expect(page.getByTestId("home")).toBeVisible()
      await page.keyboard.press("ControlOrMeta+k")
      const box = page.getByTestId("command-box")
      await expect(box).toBeVisible()
      const field = page.getByRole("combobox")
      const asked: [string, string][] = [
        ["", "at-rest"],
        ["monorepo", "long-project"],
        ["›", "actions"],
        ["migrate the invoicing", "long-task"],
      ]
      for (const [query, name] of asked) {
        await field.fill(query)
        await expect(page.getByRole("option").first()).toBeVisible()
        expect(await misfits(page), `rows at "${query}"`).toEqual([])
        await page.screenshot({
          path: info.outputPath(`command-box-${name}-${width}-${theme}.png`),
        })
      }
      await field.fill("monorepo")
      const rows = page.getByRole("option")
      const names = await rows.allTextContents()
      expect(
        names.some((text) => text.includes("enterprise-billing-and-invoicing-platform-monorepo")),
      ).toBe(true)
      expect(names.some((text) => text.includes("Migrate the invoicing and proration"))).toBe(true)
      await accessibleWithin(page, '[data-testid="command-box"]')
      await page.keyboard.press("Escape")
      await expect(box).toHaveCount(0)
    })
  }
}

test("⌘K leads with actions, names the keys, and shows Esc in the footer only", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-light", "one pass is enough")
  await page.goto("/app-demo/?in=app")
  await expect(page.getByTestId("home")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+k")
  const heads = page.locator(".q-cmd-head")
  await expect(heads.first()).toHaveText("Actions")
  expect(await heads.allTextContents()).toEqual(["Actions", "Projects", "Tasks"])
  const first = page.getByRole("option").first()
  await expect(first).toContainText("New task…")
  await expect(first).toContainText(/⇧⌘N|Ctrl\+Shift\+N/)
  await expect(page.getByRole("option", { name: /Settings › Usage/ })).toContainText(/⌘U|Ctrl\+U/)
  await expect(page.getByRole("option", { name: /^acme\/payments/ })).toContainText(/⌘1|Ctrl\+1/)
  const tasks = page.getByRole("option").filter({ has: page.locator("svg[data-agent-mark]") })
  expect(await tasks.count()).toBeGreaterThan(0)
  expect(await page.locator(".q-cmd-input").textContent()).toBe("")
  await expect(page.getByTestId("command-foot")).toContainText("esc")
  await expect(page.getByTestId("command-foot")).not.toContainText("/ Files")
})

test("⌘1 picks the first project, ⌘U opens Usage, ⇧⌘N the new task in the installed App", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-light", "one pass is enough")
  await page.goto("/app-demo/?in=app")
  await expect(page.getByTestId("home")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+k")
  await expect(page.getByTestId("command-box")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+1")
  await expect(page.getByTestId("command-box")).toHaveCount(0)
  await expect(page.getByTestId("filter-note")).toContainText("acme/payments")
  await page.keyboard.press("ControlOrMeta+u")
  await expect(page).toHaveURL(/#\/settings\/usage$/)
  await page.keyboard.press("ControlOrMeta+Shift+N")
  await expect(page.getByTestId("new-task")).toBeVisible()
})

for (const { width, height } of SIZES) {
  test(`⌘K on a task adds its files and drops the page you are on at ${width}`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "desktop-light", "the sizes are set below")
    await page.setViewportSize({ width, height })
    await openMoment(page, "verify")
    await page.keyboard.press("ControlOrMeta+p")
    const field = page.getByRole("combobox")
    await expect(field).toHaveValue("/")
    await expect(field).toHaveAttribute("placeholder", "Find a file in this task")
    await expect(page.getByRole("option").first()).toBeVisible()
    expect(await misfits(page)).toEqual([])
    await page.screenshot({ path: info.outputPath(`command-box-files-${width}.png`) })
    const files = await page.getByRole("option").allTextContents()
    expect(files.some((text) => text.includes("01-plan.md"))).toBe(true)
    await field.fill("")
    await expect(page.getByRole("option", { name: /New task in / })).toBeVisible()
    await expect(page.getByRole("option", { name: /Go to file in this task/ })).toContainText(
      /⌘P|Ctrl\+P/,
    )
    await expect(page.getByTestId("command-foot")).toContainText("/ Files")
    expect(await misfits(page)).toEqual([])
    await page.screenshot({ path: info.outputPath(`command-box-on-task-${width}.png`) })
    await field.fill("›")
    await expect(page.getByRole("option", { name: /^Home/ })).toBeVisible()
    await accessibleWithin(page, '[data-testid="command-box"]')
    await field.fill("/01-plan")
    await page.keyboard.press("Enter")
    await expect(page.getByTestId("command-box")).toHaveCount(0)
    await expect(page).toHaveURL(/#\/task\/platform~demo\/01-plan\.md$/)
  })
}

test("⇧⌘N is named in the installed App's window only, and a browser tab keeps the key", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop-light", "one pass is enough")
  const first = async (url: string) => {
    await page.goto(url)
    await expect(page.getByTestId("home")).toBeVisible()
    await page.keyboard.press("ControlOrMeta+k")
    return page.getByRole("option").first()
  }
  await expect(await first("/app-demo/?in=app")).toContainText(/⇧⌘N|Ctrl\+Shift\+N/)
  await expect(await first("/app-demo/")).not.toContainText(/⇧⌘N|Ctrl\+Shift\+N/)
  await page.keyboard.press("Escape")
  await page.keyboard.press("ControlOrMeta+Shift+N")
  await expect(page.getByTestId("new-task")).toHaveCount(0)
})

test("a chord closes the menu that was open, and the box opens alone", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-light", "one pass is enough")
  await page.goto("/app-demo/")
  await expect(page.getByTestId("home")).toBeVisible()
  await page.getByRole("button", { name: /^Account\b/ }).click()
  const menu = page.getByRole("menu")
  await expect(menu).toBeVisible()
  await page.keyboard.press("ControlOrMeta+k")
  await expect(page.getByTestId("command-box")).toBeVisible()
  await expect(menu).toHaveCount(0)
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "View options", exact: true }).click()
  await expect(page.getByTestId("view-menu")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+k")
  await expect(page.getByTestId("command-box")).toBeVisible()
  await expect(page.getByTestId("view-menu")).toHaveCount(0)
})

/** What is on top at the middle of the box: its own part, or the name of whatever covers it. */
async function topAtCentre(page: Page, testId: string): Promise<string> {
  return page.evaluate((id) => {
    const box = document.querySelector(`[data-testid="${id}"]`)
    if (box === null) return "missing"
    const rect = box.getBoundingClientRect()
    const at = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    if (at !== null && box.contains(at)) return "box"
    return at === null ? "nothing" : `${at.tagName}.${String(at.className).slice(0, 40)}`
  }, testId)
}

/** The box is on top once any opening motion has finished: nothing covers its middle. */
const expectOnTop = (page: Page, testId: string) =>
  expect.poll(() => topAtCentre(page, testId), { message: `${testId} is on top` }).toBe("box")

test("⌘K, ⌘P and ⇧⌘N open above the Review workspace", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-light", "one pass is enough")
  await page.goto("/app-demo/?moment=verify&in=app#/task/demo")
  await expect(page.getByTestId("task-view")).toBeVisible()
  await page
    .getByRole("button", { name: /^Code · / })
    .first()
    .click()
  const workspace = page.getByRole("dialog", { name: "Review the code" })
  await expect(workspace).toBeVisible()
  await page.keyboard.press("ControlOrMeta+k")
  await expect(page.getByTestId("command-box")).toBeVisible()
  await expectOnTop(page, "command-box")
  await page.screenshot({ path: info.outputPath("command-box-over-workspace.png") })
  await page.keyboard.press("Escape")
  await expect(page.getByTestId("command-box")).toHaveCount(0)
  await page.keyboard.press("ControlOrMeta+p")
  await expect(page.getByRole("combobox")).toHaveValue("/")
  await expectOnTop(page, "command-box")
  await page.keyboard.press("Escape")
  await page.keyboard.press("ControlOrMeta+Shift+N")
  await expect(page.getByTestId("new-task")).toBeVisible()
  await expectOnTop(page, "new-task")
  await page.screenshot({ path: info.outputPath("new-task-over-workspace.png") })
})

test("⌘K and ⇧⌘N open above the full-screen subagent conversation", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-light", "one pass is enough")
  await page.goto("/app-demo/?moment=now&run=running&native-agent=claude-code&in=app#/task/demo")
  await expect(page.getByTestId("task-view")).toBeVisible()
  await page.locator(".cv-worker-row").first().click()
  await page.getByRole("button", { name: "Expand subagent conversation" }).click()
  await expect(page.locator(".cv-child-modal")).toBeVisible()
  // The panel takes the focus once it is full screen; a key pressed after that is the person's.
  await expect(page.locator(".cv-child-modal .cv-child-back")).toBeFocused()
  await page.keyboard.press("ControlOrMeta+k")
  await expect(page.getByTestId("command-box")).toBeVisible()
  await expectOnTop(page, "command-box")
  await page.screenshot({ path: info.outputPath("command-box-over-subagent.png") })
  await page.keyboard.press("Escape")
  await expect(page.getByTestId("command-box")).toHaveCount(0)
  await page.keyboard.press("ControlOrMeta+Shift+N")
  await expect(page.getByTestId("new-task")).toBeVisible()
  await expectOnTop(page, "new-task")
})
