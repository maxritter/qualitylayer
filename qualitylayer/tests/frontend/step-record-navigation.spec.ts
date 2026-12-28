// The step's whole record opens from the task's Files, over the page of that step, and Back returns to it.
import { expect, test } from "./fixtures.ts"
import { openFiles } from "./task-helpers.ts"

const steps = [
  { label: "Plan", moment: "plan-approve", file: "01-plan.md" },
  { label: "Implement", moment: "now", file: "02-implement.md" },
  { label: "Verify", moment: "verify-fixing", file: "03-verify.md" },
]

for (const width of [1440, 1100])
  for (const step of steps)
    test(`${step.label}: Files opens the whole Reader and Back restores the page at ${width}px`, async ({
      page,
      context,
      browserName,
    }) => {
      await page.setViewportSize({ width, height: 1000 })
      // WebKit asks for no permission to write, and Playwright refuses one it does not know.
      await context.grantPermissions(
        browserName === "webkit" ? ["clipboard-read"] : ["clipboard-read", "clipboard-write"],
      )
      await page.goto(`/app-demo/?moment=${step.moment}&story&run=plan-ready#/task/platform~demo`)
      await expect(page.getByTestId("right-sidebar")).toBeVisible()
      const read = (await openFiles(page))
        .getByRole("button", { name: `${step.label} ${step.file}`, exact: true })
        .first()
      await expect(read).toBeVisible()
      await read.click()
      const reader = page.getByTestId("doc-reader")
      await expect(reader).toBeVisible()
      const bar = page.getByTestId("task-head")
      await expect(bar).toContainText(step.file)
      await expect(page.getByTestId("stage-list")).toHaveCount(0)
      const agents = reader.getByTestId("reader-agents")
      await expect(agents).toBeVisible()
      await agents.getByRole("button", { name: "Show", exact: true }).click()
      await expect(agents.getByRole("button", { name: "Hide", exact: true })).toBeVisible()
      await expect(agents.locator("#reader-agents-body")).not.toBeEmpty()
      await agents.getByRole("button", { name: "Hide", exact: true }).focus()
      await page.keyboard.press("Enter")
      await expect(agents.getByRole("button", { name: "Show", exact: true })).toBeVisible()
      await page.getByTestId("task-more").click()
      await page.getByTestId("copy-menu").click()
      await page.getByTestId("copy-markdown").click()
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toMatch(new RegExp(`^# ${step.label}\\b`))
      await page.getByTestId("task-more").click()
      await page.getByTestId("copy-menu").click()
      await page.getByTestId("copy-for-agent").click()
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toContain("For agents")
      await bar.getByRole("button", { name: `Back to ${step.label}`, exact: true }).focus()
      await page.keyboard.press("Enter")
      await expect(bar).not.toContainText(step.file)
      await expect(read).toBeVisible()
      await read.focus()
      await page.keyboard.press("Enter")
      await expect(bar).toContainText(step.file)
      await expect(reader.getByTestId("reader-agents")).toBeVisible()
    })
