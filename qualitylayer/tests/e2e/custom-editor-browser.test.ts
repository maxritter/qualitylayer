import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()

test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
  "the paired App saves an editor and opens real checkout files and folders as literal argv",
  async () => {
    const repo = await tmpRepo()
    let app: Awaited<ReturnType<typeof startCockpit>> | undefined
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    try {
      // The switch that keeps tests off the desktop also stops the editor, which only writes a receipt
      // here. CI keeps the command line's own browser closed.
      delete repo.env.QUALITYLAYER_NO_BROWSER
      repo.env.CI = "1"
      const work = await runAgent(repo, "add a --version flag", { build: true, stopAt: "verify" })
      const receipt = join(repo.root, "editor-arguments")
      const program = fakeExecutable(
        repo.root,
        "Record editor arguments",
        `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(receipt)}, JSON.stringify(process.argv.slice(2)) + "\\n");`,
      )
      const expectedArgs = ["--application", "Editor with spaces", "$LITERAL_EDITOR_TEXT"]
      app = await startCockpit(repo)
      const tasks = (await app.json("/api/tasks")).tasks as { id: string; slug: string }[]
      const id = tasks.find((task) => task.slug === work.taskSlug)?.id
      if (!id) throw new Error("Editor fixture task not found")
      browser = await chromium.launch({ executablePath: chrome ?? undefined, headless: true })
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
      page.setDefaultTimeout(45_000)
      await page.addLocatorHandler(page.locator('[data-testid="tour"] button.skip'), (button) =>
        button.click(),
      )
      const welcome = page
        .getByTestId("blocked")
        .filter({ has: page.getByRole("heading", { name: "QualityLayer in this browser" }) })
      await page.addLocatorHandler(welcome.locator(".foot button").first(), (button) =>
        button.click(),
      )
      const shots = process.env.QUALITYLAYER_CUSTOM_EDITOR_PROOF
      if (shots) await mkdir(shots, { recursive: true })
      await page.goto(await pairedUrl(`${app.base}/?token=${app.token}&in=app#/settings/source`))
      await page.getByRole("combobox", { name: "Open files and folders in" }).click()
      await page.getByText("Custom editor", { exact: true }).last().click()
      const input = page.getByRole("textbox", { name: "Program" })
      const args = page.getByRole("textbox", { name: "Arguments" })
      const save = page.getByRole("button", { name: "Save editor" })
      const status = page.locator(".q-editor-actions").getByRole("status")
      await webExpect(save).toBeDisabled()
      await input.fill(program)
      await args.fill(Array.from({ length: 129 }, () => "--fixture").join("\n"))
      await input.press("Enter")
      await webExpect(status).toContainText("Use up to 128 arguments, one per line.")
      const fields = page.locator(".q-editor-fields")
      const geometry = async () =>
        fields.evaluate((root) => {
          const program = root.querySelector("input")?.getBoundingClientRect()
          const args = root.querySelector("textarea")?.getBoundingClientRect()
          const save = root.querySelector("button")?.getBoundingClientRect()
          const label = root.querySelectorAll(".q-sr-l")[1]?.getBoundingClientRect()
          if (!program || !args || !save || !label)
            throw new Error("Custom editor is missing a control")
          return {
            matchedWidths: Math.abs(program.width - args.width) <= 1,
            saveBelow: save.y >= args.bottom,
            readableLabel: label.width >= 120,
            enoughEditorHeight: args.height >= 72,
            noOverflow: root.scrollWidth <= root.clientWidth,
          }
        })
      const layout = {
        matchedWidths: true,
        saveBelow: true,
        readableLabel: true,
        enoughEditorHeight: true,
        noOverflow: true,
      }
      expect(await geometry()).toEqual(layout)
      await webExpect(save).toBeEnabled()
      if (shots) await page.screenshot({ path: join(shots, "editor-error.png") })
      await args.fill(expectedArgs.join("\n"))
      await input.press("Enter")
      await webExpect(status).toHaveText("Saved")
      await webExpect(save).toBeDisabled()
      await page.reload()
      await webExpect(input).toHaveValue(program)
      await webExpect(args).toHaveValue(expectedArgs.join("\n"))
      await webExpect(
        page.getByRole("combobox", { name: "Open files and folders in" }),
      ).toContainText("Custom editor")
      for (const [width, height] of [
        [1280, 900],
        [390, 844],
      ] as const) {
        await page.setViewportSize({ width, height })
        for (const theme of ["light", "dark"] as const) {
          await app.json("/api/config", { method: "PUT", body: JSON.stringify({ theme }) })
          await page.reload()
          await webExpect(input).toHaveValue(program)
          await webExpect(input).toBeEnabled()
          await webExpect(page.locator("html")).toHaveClass(
            theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/,
          )
          await input.scrollIntoViewIfNeeded()
          expect(await geometry()).toEqual(layout)
          if (width === 390) {
            expect((await input.boundingBox())?.height).toBeGreaterThanOrEqual(44)
            expect((await save.boundingBox())?.height).toBeGreaterThanOrEqual(44)
          }
          const background = theme === "dark" ? "rgb(21, 24, 28)" : "rgb(250, 250, 250)"
          const foreground = theme === "dark" ? "rgb(203, 208, 215)" : "rgb(23, 23, 23)"
          await webExpect(input).toHaveCSS("background-color", background)
          await webExpect(input).toHaveCSS("color", foreground)
          await webExpect(args).toHaveCSS("background-color", background)
          if (shots) {
            const style = () =>
              input.evaluate((el: HTMLInputElement) => ({
                background: getComputedStyle(el).backgroundColor,
                foreground: getComputedStyle(el).color,
                opacity: getComputedStyle(el).opacity,
                disabled: el.disabled,
                active: el === document.activeElement,
                autofill: el.matches(":-webkit-autofill"),
                hovered: el.matches(":hover"),
              }))
            const first = await style()
            await page.mouse.move(4, 4)
            const resting = await style()
            await input.focus()
            const focused = await style()
            expect(focused).toMatchObject({ background, foreground, disabled: false, active: true })
            await input.blur()
            await Bun.write(
              join(shots, `style-${width}-${theme}.json`),
              JSON.stringify({ first, resting, focused }, null, 2),
            )
            await save.scrollIntoViewIfNeeded()
            await page.screenshot({ path: join(shots, `editor-${width}-${theme}.png`) })
          }
        }
      }
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto(`${app.base}/?in=app#/task/${encodeURIComponent(id)}/verify`)
      const changes = page.getByRole("button", { name: /^Code, \d+ files?/ })
      await changes.click()
      const viewer = page.getByTestId("review-workspace")
      const firstOpen = viewer.getByRole("button", { name: /^Open .+ in Custom editor$/ }).first()
      const action = await firstOpen.getAttribute("aria-label")
      if (!action) throw new Error("The review file open action has no accessible name")
      const path = action.replace(/^Open /, "").replace(/ in Custom editor$/, "")
      await firstOpen.click()
      const read = async () =>
        (
          await Bun.file(receipt)
            .text()
            .catch(() => "")
        )
          .split("\n")
          .filter(Boolean)
          .flatMap((line): string[] => JSON.parse(line))
      await webExpect.poll(read).toEqual([...expectedArgs, join(repo.repo, path)])
      await page.keyboard.press("Escape")
      await webExpect(viewer).toBeHidden()
      const files = page.getByRole("tab", { name: "Files", exact: true })
      if (!(await files.isVisible())) await page.getByTestId("sidebar-button").click()
      await files.click()
      await page.getByRole("button", { name: "Open in Custom editor", exact: true }).click()
      await webExpect
        .poll(read)
        .toEqual([...expectedArgs, join(repo.repo, path), ...expectedArgs, repo.repo])
      if (shots)
        await Bun.write(join(shots, "editor-receipt.json"), JSON.stringify(await read(), null, 2))
    } finally {
      await browser?.close()
      await app?.kill()
      repo.cleanup()
    }
  },
)
