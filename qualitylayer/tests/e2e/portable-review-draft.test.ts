import { expect, test } from "bun:test"
import type { Page } from "@playwright/test"
import { findChrome } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { present } from "../helpers/present"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const chrome = findChrome()

/** Opens the task's ⋯ menu and gives its row that asks for a review where the code lives. */
async function reviewRow(page: Page) {
  await page.getByTestId("task-more").click()
  const row = page.getByTestId("pull-request")
  await row.waitFor()
  return row
}

test.skipIf(!chrome)(
  "a company-hosted Verify opens a draft without pushing or approving",
  async () => {
    const repo = await tmpRepo()
    try {
      await runAgent(repo, "Add a version flag", {
        build: true,
        gate: (target) => (target === "final" ? "leave" : "approve"),
      })
      await repo.git([
        "remote",
        "add",
        "origin",
        "ssh://git@bitbucket.example.org:7999/EXAMPLE/tool.git",
      ])
      const refs = await repo.git(["show-ref"])
      const server = await startCockpit(repo)
      try {
        const { tasks } = (await server.json("/api/tasks")) as { tasks: { id: string }[] }
        const task = tasks[0]
        if (!task) throw new Error("Expected fixture Verify")
        const gate = async () =>
          (
            (await server.json(`/api/tasks/${encodeURIComponent(task.id)}`)).task as {
              gate: { decision: string }
            }
          ).gate.decision
        expect(await gate()).toBe("pending")
        const { code } = await server.json("/api/pair", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
        const browser = await chromium.launch({
          executablePath: present(chrome, "a Chrome install"),
          headless: true,
        })
        try {
          const context = await browser.newContext({
            permissions: ["clipboard-read", "clipboard-write"],
          })
          const page = await context.newPage()
          await page.goto(`${server.base}/pair/${code}?in=browser#/task/${task.id}/03-verify.md`)
          const dialog = page.getByRole("dialog", { name: "Request review", exact: true })
          for (const width of [390, 1280]) {
            await page.setViewportSize({ width, height: 900 })
            const row = await reviewRow(page)
            expect(await row.locator('[data-provider="bitbucket"]').count()).toBe(1)
            await row.click()
            await dialog.waitFor()
            expect(await dialog.locator('[data-provider="bitbucket"]').count()).toBe(1)
            const box = await dialog.boundingBox()
            expect(box?.width).toBeGreaterThan(width === 390 ? 335 : 700)
            expect(box?.width).toBeLessThan(width)
            const field = await dialog.getByLabel("Description", { exact: true }).boundingBox()
            expect(field?.width).toBeGreaterThan((box?.width ?? 0) * 0.8)
            if (width === 390) {
              await page.keyboard.press("Escape")
              await dialog.waitFor({ state: "hidden" })
            }
          }
          expect(await dialog.locator('[data-provider="bitbucket"]').count()).toBe(1)
          for (const [field, words] of [
            ["Title", "Review the version flag"],
            ["Description", "Check how the flag reports a prerelease."],
          ] as const) {
            const input = dialog.getByLabel(field, { exact: true })
            expect(await input.inputValue()).not.toBe("")
            await input.fill(words)
            await dialog.getByRole("button", { name: `Copy ${field.toLowerCase()}` }).click()
            expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(words)
          }
          const link = dialog.getByRole("link", { name: "Open Bitbucket" })
          expect(await link.getAttribute("href")).toBe(
            "https://bitbucket.example.org/projects/EXAMPLE/repos/tool/browse",
          )
          await context.route("https://bitbucket.example.org/**", (r) =>
            r.fulfill({ status: 200, body: "Fixture repository" }),
          )
          const [opened] = await Promise.all([page.waitForEvent("popup"), link.click()])
          await opened.waitForLoadState()
          expect(await opened.locator("body").innerText()).toContain("Fixture repository")
          await opened.close()
          await page.keyboard.press("Escape")
          await dialog.waitFor({ state: "hidden" })
          expect(await repo.git(["show-ref"])).toBe(refs)
          expect(await gate()).toBe("pending")
        } finally {
          await browser.close()
        }
      } finally {
        await server.stop()
      }
    } finally {
      repo.cleanup()
    }
  },
)

test.skipIf(!chrome)(
  "a GitLab Verify and a local Verify draft preserve their gates and repository refs",
  async () => {
    const repo = await tmpRepo()
    try {
      const built = await runAgent(repo, "Add a version flag", {
        build: true,
        gate: (target) => (target === "final" ? "leave" : "approve"),
      })
      expect(built.phases).toContain("final")
      await repo.git(["remote", "add", "origin", "git@gitlab.example.org:group/sub/tool.git"])
      const server = await startCockpit(repo)
      try {
        const { tasks } = (await server.json("/api/tasks")) as { tasks: { id: string }[] }
        const task = tasks[0]
        if (!task) throw new Error("Expected fixture task")
        const gate = async () =>
          (
            (await server.json(`/api/tasks/${encodeURIComponent(task.id)}`)).task as {
              gate: { decision: string }
            }
          ).gate.decision
        const { code } = await server.json("/api/pair", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
        const browser = await chromium.launch({
          executablePath: present(chrome, "a Chrome install"),
          headless: true,
        })
        try {
          const context = await browser.newContext({
            permissions: ["clipboard-read", "clipboard-write"],
          })
          await context.route("https://**/*", (request) => request.abort())
          const page = await context.newPage()
          await page.goto(`${server.base}/pair/${code}?in=browser#/task/${task.id}/03-verify.md`)
          const verifyRefs = await repo.git(["show-ref"])
          expect(await gate()).toBe("pending")
          const row = await reviewRow(page)
          expect(await row.textContent()).toContain("Request review…")
          await row.click()
          const merge = page.getByRole("dialog", { name: "Request review", exact: true })
          await merge.waitFor()
          expect(await merge.locator('[data-provider="gitlab"]').count()).toBe(1)
          expect(await merge.getByRole("link", { name: "Open GitLab" }).getAttribute("href")).toBe(
            "https://gitlab.example.org/group/sub/tool",
          )
          expect(await merge.getByLabel("Description", { exact: true }).inputValue()).not.toBe("")
          await page.keyboard.press("Escape")
          await merge.waitFor({ state: "hidden" })
          expect(await repo.git(["show-ref"])).toBe(verifyRefs)
          expect(await gate()).toBe("pending")
        } finally {
          await browser.close()
        }
      } finally {
        await server.stop()
      }
      await repo.git(["remote", "remove", "origin"])
      const localServer = await startCockpit(repo)
      try {
        const { tasks: localTasks } = (await localServer.json("/api/tasks")) as {
          tasks: { id: string }[]
        }
        const localTask = localTasks[0]
        if (!localTask) throw new Error("Expected fixture task")
        const localGate = async () =>
          (
            (await localServer.json(`/api/tasks/${encodeURIComponent(localTask.id)}`)).task as {
              gate: { decision: string }
            }
          ).gate.decision
        const verifyRefs = await repo.git(["show-ref"])
        const { code: localCode } = await localServer.json("/api/pair", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
        const browser = await chromium.launch({
          executablePath: present(chrome, "a Chrome install"),
          headless: true,
        })
        try {
          const context = await browser.newContext({
            permissions: ["clipboard-read", "clipboard-write"],
          })
          await context.route("https://**/*", (request) => request.abort())
          const page = await context.newPage()
          await page.goto(
            localServer.base +
              "/pair/" +
              localCode +
              "?in=browser#/task/" +
              localTask.id +
              "/03-verify.md",
          )
          const row = await reviewRow(page)
          expect(await localGate()).toBe("pending")
          await row.click()
          const draft = page.getByRole("dialog", { name: "Request review", exact: true })
          await draft.waitFor()
          expect(await draft.getByText("Local repository", { exact: true }).count()).toBe(1)
          expect(await draft.getByRole("link").count()).toBe(0)
          const title = draft.getByLabel("Title", { exact: true })
          const description = draft.getByLabel("Description", { exact: true })
          expect(await description.inputValue()).toContain("## Why")
          await title.fill("Review the completed flag")
          await description.fill("Verify the displayed version.")
          await draft.getByRole("button", { name: "Copy draft", exact: true }).click()
          expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
            "Review the completed flag\n\nVerify the displayed version.",
          )
          await page.keyboard.press("Escape")
          await draft.waitFor({ state: "hidden" })
          expect(await repo.git(["show-ref"])).toBe(verifyRefs)
          expect(await localGate()).toBe("pending")
        } finally {
          await browser.close()
        }
      } finally {
        await localServer.stop()
      }
    } finally {
      repo.cleanup()
    }
  },
)
