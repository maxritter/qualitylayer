import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { saveChatPlan } from "../../src/core/chat/documents.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, registerProject } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const request =
  "This is the original request for a Chat. Keep every word when starting the Plan. " +
  "Include the delivery conditions, links and expected behavior in the proposed change. ".repeat(
    7,
  ) +
  "The final target is the updated export form."
const saved = "# Saved proposal\n\nKeep existing exports readable.\n"

test.skipIf(chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1")(
  "Convert to task keeps long request text and working controls within desktop and phone layouts",
  async () => {
    const repo = await tmpRepo()
    let app: Awaited<ReturnType<typeof startCockpit>> | undefined
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    try {
      const ctx = realCtx({ env: repo.env, cwd: repo.repo })
      const found = await resolveRepo(ctx)
      if (!found.ok) throw Error(found.error.message)
      await registerProject(ctx, found.data)
      const fresh = await createTask(ctx, found.data, request, { type: "chat", title: "New Plan" })
      const fromSaved = await createTask(ctx, found.data, request, {
        type: "chat",
        title: "Saved Plan",
      })
      for (const task of [fresh, fromSaved])
        expect((await saveChatPlan(ctx, task, saved)).ok).toBe(true)
      const route = (slug: string) => `/api/tasks/${encodeURIComponent(`${found.data.id}~${slug}`)}`
      const hash = (slug: string) => `#/task/${encodeURIComponent(`${found.data.id}~${slug}`)}`
      app = await startCockpit(repo)
      browser = await chromium.launch({ executablePath: chrome ?? undefined, headless: true })
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
      await page.addLocatorHandler(page.locator('[data-testid="tour"] button.skip'), (button) =>
        button.click(),
      )
      const welcome = page.getByTestId("blocked").filter({
        has: page.getByRole("heading", { name: "QualityLayer in this browser" }),
      })
      await page.addLocatorHandler(welcome.locator(".foot button").first(), (button) =>
        button.click(),
      )
      const shots = process.env.QUALITYLAYER_CHAT_CONVERT_PROOF
      if (shots) await mkdir(shots, { recursive: true })
      await page.goto(await pairedUrl(`${app.base}/?token=${app.token}&in=app${hash(fresh.slug)}`))
      const convert = page.getByRole("button", { name: "Convert to task", exact: true })
      const dialog = page.getByRole("dialog", { name: "Convert to task" })
      const open = async () => {
        await convert.focus()
        await page.keyboard.press("Enter")
        await webExpect(dialog).toBeVisible()
        await webExpect(
          dialog.getByRole("button", { name: "Start the Plan", exact: true }),
        ).toBeEnabled()
      }
      const fits = async (viewport: number, theme: string) => {
        const geometry = await dialog.evaluate((popup) => {
          const box = popup.getBoundingClientRect()
          const carry = popup.querySelector(".q-chat-carry")?.getBoundingClientRect()
          const forward = [...popup.querySelectorAll("button")].find((button) =>
            /Start (?:at )?the Plan/.test(button.textContent ?? ""),
          )
          if (!carry || !forward) throw new Error("Convert dialog controls are missing")
          const button = forward.getBoundingClientRect()
          return {
            innerWidth,
            popup: {
              left: box.left,
              right: box.right,
              width: box.width,
              clientWidth: popup.clientWidth,
              scrollWidth: popup.scrollWidth,
              columns: getComputedStyle(popup).gridTemplateColumns,
            },
            carry: { left: carry.left, right: carry.right, width: carry.width },
            button: { left: button.left, right: button.right, width: button.width },
            inside:
              button.left >= box.left && button.right <= box.right && button.right <= innerWidth,
          }
        })
        if (shots) {
          await Bun.write(
            join(shots, `geometry-${viewport}-${theme}.json`),
            JSON.stringify(geometry, null, 2),
          )
          await page.screenshot({
            path: join(shots, `dialog-${viewport}-${theme}.png`),
            animations: "disabled",
          })
        }
        expect(geometry.inside).toBe(true)
        expect(geometry.popup.scrollWidth).toBeLessThanOrEqual(geometry.popup.clientWidth + 1)
        await webExpect(dialog.locator(".q-chat-request span")).toHaveAttribute("title", request)
        await webExpect(dialog.locator(".q-chat-request span")).toHaveText(request)
      }
      for (const [width, height, theme] of [
        [1440, 900, "light"],
        [1440, 900, "dark"],
        [390, 844, "light"],
        [390, 844, "dark"],
      ] as const) {
        await app.json("/api/config", { method: "PUT", body: JSON.stringify({ theme }) })
        await page.setViewportSize({ width, height })
        await page.reload()
        await webExpect(page.locator("html")).toHaveClass(
          theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/,
        )
        await open()
        await fits(width, theme)
        const feature = dialog.getByRole("radio", { name: "Feature", exact: true })
        await feature.focus()
        await page.keyboard.press("ArrowRight")
        await webExpect(dialog.getByRole("radio", { name: "Bugfix", exact: true })).toHaveAttribute(
          "aria-checked",
          "true",
        )
        await page.keyboard.press("ArrowLeft")
        await webExpect(feature).toHaveAttribute("aria-checked", "true")
        await dialog.getByRole("radio", { name: /Plan with QualityLayer/ }).focus()
        await page.keyboard.press("ArrowRight")
        await webExpect(
          dialog.getByRole("radio", { name: "Saved plan", exact: true }),
        ).toHaveAttribute("aria-checked", "true")
        await webExpect(
          dialog.getByRole("button", { name: "Start at the Plan", exact: true }),
        ).toBeEnabled()
        await page.keyboard.press("ArrowLeft")
        await dialog.getByRole("button", { name: "Cancel", exact: true }).focus()
        await page.keyboard.press("Enter")
        await webExpect(dialog).toBeHidden()
        expect((await app.json(route(fresh.slug))).task).toMatchObject({ stage: "chat", request })
      }
      await page.setViewportSize({ width: 1440, height: 900 })
      await open()
      await dialog.getByRole("button", { name: "Start the Plan", exact: true }).focus()
      await page.keyboard.press("Enter")
      await webExpect(dialog.getByRole("alert")).toContainText(
        "Take control of the existing agent window before starting the Plan.",
      )
      expect((await app.json(route(fresh.slug))).task).toMatchObject({ stage: "chat", request })

      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(`${app.base}/?in=app${hash(fromSaved.slug)}`)
      await open()
      await dialog.getByRole("radio", { name: "Feature", exact: true }).focus()
      await page.keyboard.press("ArrowRight")
      await webExpect(dialog.getByRole("radio", { name: "Bugfix", exact: true })).toHaveAttribute(
        "aria-checked",
        "true",
      )
      await dialog.getByRole("radio", { name: /Plan with QualityLayer/ }).focus()
      await page.keyboard.press("ArrowRight")
      await dialog.getByRole("button", { name: "Start at the Plan", exact: true }).focus()
      await page.keyboard.press("Enter")
      await webExpect
        .poll(async () => (await app?.json(route(fromSaved.slug)))?.task)
        .toMatchObject({ stage: "plan", type: "bugfix", request })
      expect(await Bun.file(join(fromSaved.dir, "original-plan.md")).text()).toBe(saved)
    } finally {
      await browser?.close()
      await app?.kill()
      repo.cleanup()
    }
  },
)
