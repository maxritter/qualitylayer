import type { Locator, Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"

const RUNNING = "/app-demo/?moment=now&run=plan-ready#/task/demo"
/** A session of 2,000 short turns: the page draws the newest it holds and reads the rest on request. */
const LONG = "/app-demo/?moment=now&run=plan-ready&turns=2000#/task/demo"

const logOf = (page: Page) => page.getByRole("log", { name: "Claude Code conversation" })

/** The Agent sidebar at the width the design names: 520 px. */
async function sidebarAt(page: Page, width: number) {
  const handle = page.getByRole("separator", { name: "Resize sidebar width", exact: true })
  await handle.focus()
  for (let step = 0; step < 40; step++) {
    const now = Number(await handle.getAttribute("aria-valuenow"))
    if (now === width) return
    await page.keyboard.press(now < width ? "ArrowLeft" : "ArrowRight")
  }
}

/** A message sent into the demo ends its illustrated work, so the turn finishes. */
async function finishTurn(page: Page, text = "Thanks") {
  await page.getByRole("textbox", { name: "Message Claude Code" }).fill(text)
  await page.keyboard.press("Enter")
  // While the agent works the message waits in the queue until it is sent with an interrupt; once the
  // turn has ended it goes straight in.
  const queued = page.getByRole("button", { name: "Interrupt and send" })
  if (await queued.isVisible()) await queued.click()
  await expect(logOf(page).getByText("This demonstration runs no agent").last()).toBeVisible()
}

async function insideLog(log: Locator) {
  return log.evaluate((node) => {
    const frame = node.getBoundingClientRect()
    const escaped = [...node.querySelectorAll<HTMLElement>(".cv-vitem *")]
      .filter((element) => {
        const box = element.getBoundingClientRect()
        return box.width > 0 && (box.left < frame.left - 1 || box.right > frame.right + 1)
      })
      .map((element) => element.className || element.tagName)
    return { escaped, wide: node.scrollWidth > node.clientWidth + 1 }
  })
}

const width = 1024
const height = 720

test("1024: a finished turn folds, names its files and commit as chips and ends with its changes", async ({
  page,
}, info) => {
  await page.setViewportSize({ width, height })
  await page.goto(RUNNING)
  const log = logOf(page)
  await expect(log).toBeVisible()
  await sidebarAt(page, 520)

  // The turn that runs shows what the agent does; the helper it started is listed once, in its tray.
  await expect(log.getByRole("button", { name: /Thinking/ })).toBeVisible()
  await expect(log.getByRole("button", { name: /^Worked/ }).first()).toBeVisible()
  await expect(log.getByText("Find every place that closes a payment")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Open Explore conversation" })).toBeVisible()

  await finishTurn(page)
  const folds = log.getByRole("button", { name: /^Worked for/ })
  await expect(folds).toHaveCount(2)
  await expect(log.getByRole("button", { name: /Thinking/ })).toHaveCount(0)
  // The answer, the workflow's own commands and the changes stay in view.
  await expect(log.getByText("Plan validates", { exact: true })).toBeVisible()
  await expect(log.getByText("Both findings are in the Plan")).toBeVisible()
  const card = log.getByRole("region", { name: "Changes in this turn: 3 files" })
  await expect(card).toBeVisible()
  await expect(card).toContainText("+48")
  await expect(card.getByRole("button", { name: /^Open / })).toHaveCount(1)
  await card.getByRole("button", { name: "2 more" }).click()
  await expect(card.getByRole("listitem")).toHaveCount(3)
  await card.getByRole("button", { name: "Show fewer" }).click()

  expect(await insideLog(log), "nothing in a turn leaves the log").toEqual({
    escaped: [],
    wide: false,
  })
  // The summary of the changes is one row at this width, as the model draws it.
  const spread = await card.locator(".cv-changes-h").evaluate((row) => {
    const centres = [...row.children].map((child) => {
      const box = child.getBoundingClientRect()
      return box.top + box.height / 2
    })
    return Math.max(...centres) - Math.min(...centres)
  })
  expect(spread, "the changes summary stays on one row").toBeLessThan(4)
  await geometry(page)
  await accessible(page)
  await page.screenshot({ path: info.outputPath(`finished-${width}.png`) })

  // Opening the fold shows the thinking and the calls.
  await folds.last().click()
  await expect(log.getByRole("button", { name: /Thinking/ })).toHaveCount(1)
  expect(await insideLog(log)).toEqual({ escaped: [], wide: false })
  await folds.last().click()
  await expect(log.getByRole("button", { name: /Thinking/ })).toHaveCount(0)
})

test("1024: chips open the file or the commit, and the strip moves between turns", async ({
  page,
}) => {
  await page.setViewportSize({ width, height })
  await page.goto(RUNNING)
  const log = logOf(page)
  await expect(log).toBeVisible()
  await sidebarAt(page, 520)
  await finishTurn(page)

  // A commit opens the task's changes in the Review workspace, at the first file, and Esc returns to the
  // turn; a task document opens in the Reader. Back returns to the turn.
  await log.getByRole("button", { name: "Open commit 9ece81d" }).click()
  await expect(page.getByRole("region", { name: "Review the code" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("region", { name: "Review the code" })).toHaveCount(0)
  await log.getByRole("button", { name: "Open 01-plan.md" }).first().click()
  await expect(page).toHaveURL(/#\/task\/platform~demo\/01-plan\.md$/)
  await page.goBack()
  await expect(log.getByText("Thanks", { exact: true })).toBeVisible()

  // One mark for each message of the person; the turn in view is the one marked.
  const strip = page.getByRole("navigation", { name: "Turns" })
  await expect(strip.getByRole("button")).toHaveCount(3)
  // At the end of the conversation the last turn is the one marked.
  const toLatest = page.getByRole("button", { name: "Jump to latest" })
  if (await toLatest.isVisible()) await toLatest.click()
  await expect(strip.getByRole("button").last()).toHaveAttribute("aria-current", "true")
  await strip.getByRole("button", { name: /Plan the payments fix with me/ }).click()
  await expect(log.getByText("Plan the payments fix with me.")).toBeVisible()
  await expect.poll(() => log.evaluate((node) => node.scrollTop)).toBeLessThan(40)
  await expect(strip.getByRole("button").first()).toHaveAttribute("aria-current", "true")
  // The keys step between turns, with focus on the mark.
  await strip.getByRole("button").first().focus()
  await page.keyboard.press("ArrowDown")
  await expect(strip.getByRole("button").nth(1)).toBeFocused()
  await expect(log.getByText("Explain how a retry and a crash stay safe.")).toBeVisible()
  await page.keyboard.press("End")
  await expect(strip.getByRole("button").last()).toBeFocused()
  await expect(log.getByText("Thanks", { exact: true })).toBeVisible()
  await page.keyboard.press("Home")
  await expect(strip.getByRole("button").first()).toBeFocused()
})

test("new output follows the end only while the reader is there", async ({ page }) => {
  await page.goto(RUNNING)
  const log = logOf(page)
  await expect(log).toBeVisible()
  const gap = () => log.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)
  await finishTurn(page, "First")
  // Opening placed the reader at the start of the latest exchange; the end is one click away.
  const toLatest = page.getByRole("button", { name: "Jump to latest" })
  if (await toLatest.isVisible()) await toLatest.click()
  await expect.poll(gap).toBeLessThan(4)
  // From the end, new output is followed.
  await finishTurn(page, "Next")
  await expect.poll(gap).toBeLessThan(4)
  // The reader goes up: the next message does not take the place from them.
  // On a slow machine the log may still be following the last message when the reader leaves.
  await expect(async () => {
    await log.evaluate((node) => {
      node.scrollTop = 0
    })
    await expect(toLatest).toBeVisible({ timeout: 500 })
  }).toPass()
  const top = await log.evaluate((node) => node.scrollTop)
  await finishTurn(page, "Second")
  expect(await log.evaluate((node) => node.scrollTop)).toBe(top)
  await page.getByRole("button", { name: "Jump to latest" }).click()
  await expect.poll(gap).toBeLessThan(4)
  await expect(page.getByRole("button", { name: "Jump to latest" })).toHaveCount(0)
})

test("a long session draws only the turns near the window and keeps its place when older ones open", async ({
  page,
}) => {
  await page.goto(LONG)
  const log = logOf(page)
  await expect(log.getByText("Question 2000:")).toBeVisible()
  const drawn = () => page.locator(".cv-turn").count()
  expect(await drawn()).toBeLessThan(40)
  const strip = page.getByRole("navigation", { name: "Turns" })
  expect(await strip.getByRole("button").count()).toBeLessThan(80)
  await expect(strip.getByRole("button", { name: /Question 2000/ })).toHaveAttribute(
    "aria-current",
    "true",
  )

  await page.evaluate(async () => {
    await document.fonts.ready
  })
  await strip.getByRole("button", { name: /Question 2000/ }).press("Home")
  await expect(log.getByText("Question 1851:")).toBeInViewport()
  await log.hover()
  await page.mouse.wheel(0, -200)
  await expect.poll(() => log.evaluate((node) => node.scrollTop)).toBe(0)
  const earlier = page.getByRole("button", { name: /^Show \d+ earlier messages$/ })
  await expect(earlier).toBeInViewport({ ratio: 1 })
  await expect(earlier).toHaveText("Show 3700 earlier messages")
  // Question 1851 is the first held turn. Measure that same message while it is inside the log.
  const settledOffset = () =>
    log.evaluate(async (node) => {
      const offset = () => {
        const anchor = Array.from(node.querySelectorAll(".cv-you")).find((turn) =>
          turn.textContent?.startsWith("Question 1851:"),
        )
        if (!anchor) return null
        const frame = node.getBoundingClientRect()
        const box = anchor.getBoundingClientRect()
        return box.top >= frame.top && box.bottom <= frame.bottom ? box.top - frame.top : null
      }
      const first = offset()
      if (first === null) return null
      // The virtualizer may adjust the scroll position as the prepended turns are measured.
      for (let frame = 0; frame < 2; frame++) {
        await new Promise(requestAnimationFrame)
        const next = offset()
        if (next === null || Math.abs(next - first) > 0.5) return null
      }
      return first
    })
  let before = 0
  await expect
    .poll(
      async () => {
        const offset = await settledOffset()
        if (offset === null) return false
        before = offset
        return true
      },
      { message: "Question 1851 is visible at a settled position before loading" },
    )
    .toBe(true)
  await earlier.click()
  await expect(earlier).toHaveText("Show 3400 earlier messages")
  await expect
    .poll(
      async () => {
        const offset = await settledOffset()
        return offset === null ? Number.POSITIVE_INFINITY : Math.abs(offset - before)
      },
      { message: "Question 1851 remains visible within 6 px after older turns load" },
    )
    .toBeLessThan(6)
  expect(await drawn()).toBeLessThan(40)
  expect(await strip.getByRole("button").count()).toBeLessThan(80)
})

test("explicit turn navigation wins over a pending older-message anchor", async ({ page }) => {
  await page.goto(LONG)
  const log = logOf(page)
  const strip = page.getByRole("navigation", { name: "Turns" })
  const earlier = page.getByRole("button", { name: /^Show \d+ earlier messages$/ })
  await expect(log.getByText("Question 2000:")).toBeVisible()
  await log.evaluate((node) => {
    node.scrollTop = 0
  })
  await earlier.click()
  await expect(earlier).toHaveText("Show 3400 earlier messages")
  await strip.locator('button[tabindex="0"]').press("Home")
  await expect(log.getByText("Question 1701:")).toBeVisible()
  await expect(strip.getByRole("button", { name: /Question 1701:/ })).toHaveAttribute(
    "aria-current",
    "true",
  )
  await strip.getByRole("button", { name: /Question 1701:/ }).press("ArrowDown")
  await expect(log.getByText("Question 1702:")).toBeVisible()
  await expect(strip.getByRole("button", { name: /Question 1702:/ })).toHaveAttribute(
    "aria-current",
    "true",
  )

  await earlier.click()
  await expect(earlier).toHaveText("Show 3100 earlier messages")
  await page.getByRole("button", { name: "Jump to latest", exact: true }).click()
  await expect(log.getByText("Question 2000:")).toBeVisible()
  await expect(strip.getByRole("button", { name: /Question 2000:/ })).toHaveAttribute(
    "aria-current",
    "true",
  )
})
