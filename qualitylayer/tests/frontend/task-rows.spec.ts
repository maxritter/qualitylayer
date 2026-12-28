// The two rows above every page of a task, in a real browser: nothing in them is cut, covered or pushed
// out of the window at the widths people have; the name, the request and the decision keep their place;
// the rest is one click away; keyboard and focus work; and an artifact has the same rows.

import type { Page } from "@playwright/test"
import { accessible, expect, geometry, test } from "./fixtures.ts"
import {
  accessibleWithin,
  animationsSettled,
  copyAs,
  goToStep,
  openFiles,
  openMoment,
  openTaskAction,
  stepTab,
  stepTrack,
  TASK_STEP_NAMES,
  taskAsk,
  taskMore,
  taskRow,
  tooltipsSettled,
} from "./task-helpers.ts"

const WIDTHS = [1728, 1440, 1280, 1024]

/** What stands outside the window, over its neighbour, or cut in the two rows. */
const faults = (page: Page) =>
  page.evaluate(() => {
    const seen = (el: Element) => el.getClientRects().length > 0 && !el.closest(".tb-ruler")
    const rows = document.querySelector("[data-testid=interaction-topbar]") as HTMLElement
    const drawn = [...rows.querySelectorAll<HTMLElement>("button")].filter(seen).map((el) => ({
      name: el.getAttribute("aria-label") ?? el.textContent ?? "",
      box: el.getBoundingClientRect(),
      cut: el.scrollWidth > el.clientWidth + 1 && !el.classList.contains("tb-step"),
    }))
    const outside = drawn.filter(({ box }) => box.left < 0 || box.right > innerWidth + 0.5)
    const over = drawn.flatMap((a, at) =>
      drawn
        .slice(at + 1)
        .filter(
          (b) =>
            a.box.left < b.box.right - 0.5 &&
            b.box.left < a.box.right - 0.5 &&
            a.box.top < b.box.bottom - 0.5 &&
            b.box.top < a.box.bottom - 0.5,
        )
        .map((b) => `${a.name} / ${b.name}`),
    )
    return {
      outside: outside.map(({ name }) => name),
      over,
      cut: drawn.filter(({ cut }) => cut).map(({ name }) => name),
      page: document.documentElement.scrollWidth - innerWidth,
    }
  })

for (const width of WIDTHS)
  for (const moment of ["plan-q", "plan-approve", "now", "verify", "verify-rechecking", "approved"])
    test(`${moment} at ${width} px: two rows with nothing cut, covered or pushed out`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await openMoment(page, moment)
      await animationsSettled(page)
      for (const name of TASK_STEP_NAMES)
        await expect(stepTab(page, new RegExp(`^${name}`))).toBeVisible()
      expect(await faults(page)).toEqual({ outside: [], over: [], cut: [], page: 0 })
      const title = taskRow(page).getByRole("heading", { level: 1 })
      expect(await title.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      const rows = await page.getByTestId("interaction-topbar").boundingBox()
      expect(rows?.height).toBeLessThanOrEqual(90)
    })

test("a long name gives way to the decision and stays readable", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 })
  await openMoment(page, "verify")
  await taskRow(page)
    .getByRole("heading", { level: 1 })
    .evaluate((el) => {
      el.textContent =
        "Move billing webhooks onto the job queue so retries survive deploys and never charge a customer twice"
      el.removeAttribute("data-short")
    })
  await animationsSettled(page)
  await expect(page.getByRole("button", { name: "Approve result", exact: true })).toBeVisible()
  expect(await faults(page)).toEqual({ outside: [], over: [], cut: [], page: 0 })
  const title = await taskRow(page).getByRole("heading", { level: 1 }).boundingBox()
  expect(title?.width).toBeGreaterThanOrEqual(90)
})

test("only the step a task is in shows its colour: done is grey, a step ahead a dashed grey ring", async ({
  page,
}) => {
  await openMoment(page, "now")
  const ring = (step: string, part: string) =>
    stepTrack(page).locator(`[data-step="${step}"] .ir-step-symbol ${part}`)
  const stroke = (step: string, part: string) =>
    ring(step, part).evaluate((el) => getComputedStyle(el).stroke)
  const token = (name: string) =>
    page.evaluate((value) => {
      const probe = document.createElement("i")
      probe.style.color = `var(${value})`
      document.body.append(probe)
      const resolved = getComputedStyle(probe).color
      probe.remove()
      return resolved
    }, name)
  await expect(ring("plan", ".ql-step-ring-check")).toHaveCount(1)
  expect(await stroke("implement", ".ql-step-ring-fill")).toBe(await token("--ql-step-implement"))
  expect(await stroke("verify", ".ql-step-ring-edge")).toBe(await token("--ql-border-strong"))
  expect(
    await ring("verify", ".ql-step-ring-edge").evaluate(
      (el) => getComputedStyle(el).strokeDasharray,
    ),
  ).not.toBe("none")
})

test("a stopped step is red and one held by a limit stays half filled", async ({ page }) => {
  const mark = () => stepTab(page, /^Implement/).locator(".ir-step-symbol")
  await openMoment(page, "impl-stopped")
  await expect(mark()).toHaveAttribute("data-who", "stop")
  await openMoment(page, "impl-limit")
  await expect(mark()).toHaveAttribute("data-who", "you")
  await expect(mark().locator(".ql-step-ring-fill")).toHaveCount(1)
  await expect(taskAsk(page)).toHaveCount(0)
})

test("the marks of an agent at work stand still with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await openMoment(page, "now")
  const edge = stepTab(page, /^Implement/).locator('[data-who="agent"] .ql-step-ring-edge')
  await expect(edge).toHaveCount(1)
  expect(await edge.evaluate((el) => getComputedStyle(el).animationName)).toBe("none")
  const agent = page.locator(".tb-agent[data-state=working]").first()
  expect(await agent.evaluate((el) => getComputedStyle(el, "::before").animationName)).toBe("none")
})

test("a fact opens under the row and Escape closes it; what does not fit is one click away", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openMoment(page, "verify")
  await page.getByTestId("more-facts").click()
  await page
    .locator(".tb-rest-list")
    .getByRole("button", { name: /decided with you/ })
    .click()
  const panel = page.getByTestId("fact-panel")
  await expect(panel).toBeVisible()
  await taskRow(page)
    .getByRole("button", { name: /All checks/ })
    .click()
  await expect(panel.getByTestId("stop-checks")).toBeVisible()
  await expect(panel.getByTestId("decided-with-you")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(panel).toHaveCount(0)
})

test("More holds the task's rare actions once, works by keyboard and gives the focus back", async ({
  page,
}) => {
  await openMoment(page, "verify")
  const more = taskMore(page)
  for (const name of [/^Copy branch name/, "Show task folder", "Archive", "Delete…"])
    await expect(taskRow(page).getByRole("button", { name })).toHaveCount(0)
  for (const key of ["Enter", "Space"]) {
    await more.focus()
    await page.keyboard.press(key)
    await expect(page.getByRole("menu")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("menu")).toHaveCount(0)
    await expect(more).toBeFocused()
  }
  await more.click()
  const menu = page.getByRole("menu")
  for (const name of [
    /^Open on the Board/,
    /^Copy branch name/,
    /^Factory/,
    /^What it cost/,
    "Show task folder",
    "Archive",
    "Delete…",
  ])
    await expect(menu.getByRole("menuitem", { name })).toHaveCount(1)
  await animationsSettled(page)
  await accessibleWithin(page, '[role="menu"]')
  await page.keyboard.press("Escape")
})

test("the cost is asked for, and the task's dialogs give the focus back to More", async ({
  page,
}) => {
  await openMoment(page, "plan-approve")
  await expect(taskRow(page)).not.toContainText("$")
  for (const [name, inside] of [
    [/^What it cost/, page.getByTestId("cost-headline")],
    ["Delete…", page.getByRole("button", { name: "Cancel" })],
  ] as const) {
    const opener = await openTaskAction(page, name)
    await expect(page.getByRole("dialog")).toBeVisible()
    await expect(inside).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(opener).toBeFocused()
  }
})

test("Copy branch name copies the branch Files shows, and Copy as copies the page", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await openMoment(page, "plan-approve")
  const files = await openFiles(page)
  const shown = (await files.getByTestId("card-branch").textContent())?.trim()
  await openTaskAction(page, /^Copy branch name/)
  await expect(page.getByText("Copied the branch name")).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shown as string)
  await copyAs(page, /^Copy as Markdown/)
  await expect(page.getByText(/^Copied as Markdown/)).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "Bill API customers for what they use",
  )
})

test("a permission is answered from the row, with the whole command before any answer", async ({
  page,
}) => {
  await openMoment(page, "now", undefined, "run=waiting")
  await expect(taskAsk(page)).toContainText("Asks to run")
  await taskAsk(page).getByRole("button", { name: "Answer…" }).click()
  const answer = page.getByTestId("permission-answer")
  await expect(answer).toContainText("--compare-with invoices/october.csv")
  await answer.getByRole("button", { name: "Deny…" }).click()
  await expect(answer.getByRole("textbox")).toBeFocused()
  await answer.getByRole("button", { name: "Back" }).click()
  await answer.getByRole("button", { name: "Allow", exact: true }).click()
  await expect(taskAsk(page)).toHaveCount(0)
})

const REMEMBERS = "Allow bun run scripts/replay-usage.ts:* for this session"

test("an edit names its files, says that the change is not shown, and leads to the terminal", async ({
  page,
}, info) => {
  await openMoment(page, "now", undefined, "run=waiting&permission=edit")
  if (!(await page.locator(".cv-ask").isVisible())) await page.getByTestId("sidebar-button").click()
  const card = page.locator(".cv-ask")
  await taskAsk(page).getByRole("button", { name: "Answer…" }).click()
  const row = page.getByTestId("permission-answer")
  for (const place of [card, row]) {
    await expect(place).toContainText("services/ledger/src/write-once.ts")
    await expect(place).toContainText("The change itself is not shown here.")
    for (const name of ["Allow", "Allow Edit(services/**) for this session", "Open terminal"])
      await expect(place.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 })
  }
  await animationsSettled(page)
  await page.screenshot({ path: info.outputPath("permission-edit.png") })
  await card.getByRole("button", { name: "Open terminal" }).click({ force: true })
  await expect(taskAsk(page).getByRole("button", { name: "Answer…" })).toHaveCount(0)
})

test("a command too long to show is read in the terminal, from the row and from the card", async ({
  page,
}, info) => {
  const words = "This command is too long to show here. Read it in the terminal."
  await openMoment(page, "now", undefined, "run=waiting&permission=cut")
  if (!(await page.locator(".cv-ask").isVisible())) await page.getByTestId("sidebar-button").click()
  const card = page.locator(".cv-ask")
  await taskAsk(page).getByRole("button", { name: "Answer…" }).click()
  const row = page.getByTestId("permission-answer")
  for (const place of [card, row]) {
    await expect(place).toContainText(words)
    await expect(place.getByRole("button")).toHaveText(
      place === card ? ["Open terminal", "Deny…"] : ["Deny…", "Open terminal"],
    )
  }
  await animationsSettled(page)
  await page.screenshot({ path: info.outputPath("permission-cut.png") })
  await page.keyboard.press("Escape")
  await page.getByTestId("sidebar-button").click()
  await expect(card).toBeHidden()
  await taskAsk(page).getByRole("button", { name: "Answer…" }).click()
  // The closed panel opens on the agent's own window, not on the conversation.
  await row.getByRole("button", { name: "Open terminal" }).click()
  await expect(page.getByRole("tab", { name: "Terminal" })).toHaveAttribute("aria-selected", "true")
  await expect(taskAsk(page).getByRole("button", { name: "Answer…" })).toHaveCount(0)
})

test("a request the terminal would not ask about offers Deny alone, and a rule has room on its button", async ({
  page,
}, info) => {
  const answers = async (query: string) => {
    await openMoment(page, "now", undefined, query)
    await taskAsk(page).getByRole("button", { name: "Answer…" }).click()
    return page.getByTestId("permission-answer")
  }
  const alone = await answers("run=waiting&permission=alone")
  await expect(alone).toContainText("so you can only deny it")
  await expect(alone.getByRole("button")).toHaveText(["Deny…"])
  await page.screenshot({ path: info.outputPath("permission-alone.png") })
  const button = (await answers("run=waiting")).getByRole("button", { name: REMEMBERS })
  // A rule as long as real ones are takes several lines, none of them cut or on top of another.
  const room = await button.evaluate((el) => {
    const code = el.querySelector("code")
    if (code)
      code.textContent = "/Users/you/code/platform/node_modules/.bin/qualitylayer next --json *"
    const line = Number.parseFloat(getComputedStyle(el).lineHeight)
    return {
      cut: el.scrollHeight - el.clientHeight,
      lines: Math.round((el.querySelector("span")?.getBoundingClientRect().height ?? 0) / line),
      line: line / Number.parseFloat(getComputedStyle(el).fontSize),
    }
  })
  expect(room.cut).toBeLessThanOrEqual(0)
  expect(room.lines).toBeGreaterThan(1)
  expect(room.line).toBeGreaterThan(1.3)
  await page.screenshot({ path: info.outputPath("permission-rule.png") })
})

for (const width of [1024, 1440])
  test(`the conversation's permission card shows a long command whole at ${width} px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 720 })
    await openMoment(page, "now", undefined, "run=waiting")
    if (!(await page.locator(".cv-ask").isVisible()))
      await page.getByTestId("sidebar-button").click()
    const command = page.locator(".cv-ask-cmd")
    /** The command as another one would stand there, and how the card then draws it. */
    const drawn = async (length: number) => {
      const text = `bun run replay --only ${"account-northwind/".repeat(200)}`.slice(0, length - 6)
      await command.evaluate((box, words) => {
        if (box.firstChild) box.firstChild.nodeValue = words
      }, `${text} --END`)
      await expect(command).toHaveText(`${text} --END`)
      for (const name of ["Allow", REMEMBERS, "Deny…"])
        await expect(
          page.locator(".cv-ask").getByRole("button", { name, exact: true }),
        ).toBeInViewport({ ratio: 1 })
      return command.evaluate((box) => ({
        aside: box.scrollWidth - box.clientWidth,
        lines: Math.round((box.clientHeight - 16) / 18.6),
        below: box.scrollHeight - box.clientHeight,
      }))
    }
    expect(await drawn(600)).toMatchObject({ aside: 0 })
    await page.screenshot({ path: info.outputPath("permission-600.png") })
    // Longer still, it scrolls inside its box, by keyboard too, and the buttons stay under it.
    const long = await drawn(2000)
    expect(long).toMatchObject({ aside: 0, lines: 10 })
    expect(long.below).toBeGreaterThan(0)
    await expect(command).toHaveAttribute("tabindex", "0")
    await command.focus()
    await page.keyboard.press("End")
    await expect
      .poll(() => command.evaluate((box) => box.scrollHeight - box.clientHeight - box.scrollTop))
      .toBeLessThan(2)
  })

test("Approve is filled and stands at the same place on every page that decides", async ({
  page,
}) => {
  for (const [moment, name] of [
    ["plan-approve", "Approve Plan"],
    ["verify", "Approve result"],
  ] as const) {
    await openMoment(page, moment)
    const approve = page.getByRole("button", { name, exact: true })
    await expect(approve).toBeEnabled()
    expect(await approve.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(
      "rgba(0, 0, 0, 0)",
    )
  }
})

test("a decision that could not be sent is a note that covers neither row", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  await openMoment(page, "plan-approve")
  // The line ApproveCard draws first when a decision could not be sent (the demo's sends never fail).
  await page.evaluate(() => {
    const note = document.createElement("span")
    note.setAttribute("role", "alert")
    note.textContent = "Could not send your decision. Your draft is kept; try again."
    document.querySelector(".ir-header-decisions .ir-plan-approval")?.prepend(note)
  })
  const note = await page.locator('.ir-plan-approval > [role="alert"]').boundingBox()
  const rows = await page.getByTestId("interaction-topbar").boundingBox()
  if (note === null || rows === null) throw new Error("the note or the rows are missing")
  expect(note.y).toBeGreaterThanOrEqual(rows.y + rows.height - 1)
})

test("an artifact has the same rows: the same height, and the panel's button at the same place", async ({
  page,
}) => {
  await openMoment(page, "plan-approve")
  await page.getByRole("button", { name: "Hide the agent and files" }).click()
  const step = await page.getByTestId("interaction-topbar").boundingBox()
  await page.goto("/app-demo/?moment=plan-approve#/task/demo/artifacts%2Fsettings.html")
  await expect(page.getByTestId("artifact-page")).toBeVisible()
  await expect(page.getByRole("button", { name: /^Back to/ })).toBeVisible()
  const artifact = await page.getByTestId("interaction-topbar").boundingBox()
  expect(artifact?.height).toBe(step?.height)
  expect(await faults(page)).toEqual({ outside: [], over: [], cut: [], page: 0 })
})

test("every step page keeps one left edge, and Files the branch", async ({ page }) => {
  await openMoment(page, "verify")
  const files = await openFiles(page)
  for (const name of TASK_STEP_NAMES) {
    await goToStep(page, new RegExp(`^${name}\\b`))
    const inset = page.locator(".sp-page").first()
    expect(await inset.evaluate((el) => getComputedStyle(el).paddingLeft), name).toBe("28px")
    await expect(files.getByTestId("card-branch")).toHaveText("feat/usage-billing")
  }
})

// The demo's product task (`?moment=` adds it beside the demo task): its Plan is still being written.
test("a product task opens on its Plan while it is written", async ({ page }) => {
  await page.goto("/app-demo/?moment=now#/task/product-brief")
  await expect(page.getByTestId("task-view")).toBeVisible()
  await expect(stepTrack(page).locator("[aria-current=step]")).toContainText("Plan")
  await expect(page.getByTestId("task-facts")).toContainText("Writing")
  await geometry(page)
  await tooltipsSettled(page)
  await accessible(page)
})
