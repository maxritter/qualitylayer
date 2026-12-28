import { expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { present } from "../helpers/present"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()

test.skipIf(chrome === null)(
  "View changes opens the registered patch and file version after a branch rewrite",
  async () => {
    const repo = await tmpRepo()
    try {
      const base = (await repo.git(["rev-parse", "HEAD"])).trim()
      const plan = await runAgent(repo, "Review the recorded source", { gate: leaveAtPlan })
      expect(plan.final.json.left).toBe(true)
      await Bun.write(join(repo.repo, "a-owned.ts"), 'export const first = "registered-a"\n')
      await Bun.write(join(repo.repo, "b-owned.ts"), 'export const second = "registered-b"\n')
      await repo.git(["add", "--", "a-owned.ts", "b-owned.ts"])
      await repo.git(["commit", "-m", "fixture: recorded task patch"])
      const recorded = (await repo.git(["rev-parse", "HEAD"])).trim()
      const receipts = Array.from(
        new Bun.Glob(`projects/*/tasks/${plan.taskSlug}`).scanSync({
          cwd: join(repo.home, ".qualitylayer"),
          absolute: true,
          onlyFiles: false,
        }),
      )
      expect(receipts).toHaveLength(1)
      const record = join(present(receipts[0], "receipts[0]"), "slice-commits.json")
      await Bun.write(record, JSON.stringify([recorded]))
      await repo.git(["reset", "--hard", base])
      await Bun.write(join(repo.repo, "b-owned.ts"), 'export const second = "unregistered"\n')
      await Bun.write(join(repo.repo, "foreign.ts"), 'export const unrelated = "foreign"\n')
      await repo.git(["add", "--", "b-owned.ts", "foreign.ts"])
      await repo.git(["commit", "-m", "fixture: unrelated replacement"])
      const head = await repo.git(["rev-parse", "HEAD"])
      const app = await startCockpit(repo)
      try {
        const { tasks } = (await app.json("/api/tasks")) as { tasks: { id: string }[] }
        const id = tasks[0]?.id
        if (!id) throw new Error("The fixture Plan is missing")
        const browser = await chromium.launch({ executablePath: chrome ?? "", headless: true })
        try {
          const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
          await page.goto(
            await pairedUrl(`${app.base}/?token=${app.token}&in=browser#/task/${id}/01-plan.md`),
          )
          const files = page.getByRole("tab", { name: "Files", exact: true })
          const sidebarBtn = page.getByTestId("sidebar-button")
          const welcome = page.getByRole("button", { name: "Continue", exact: true })
          const skip = page.getByRole("button", { name: "Skip", exact: true })
          await webExpect
            .poll(
              async () =>
                (await files.isVisible()) ||
                (await sidebarBtn.isVisible()) ||
                (await welcome.isVisible()) ||
                (await skip.isVisible()),
            )
            .toBe(true)
          if (await welcome.isVisible()) await welcome.click()
          if (await skip.isVisible()) await skip.click()
          if (!(await files.isVisible())) await sidebarBtn.click()
          await files.click()
          await page.getByTestId("card-view-changes").click()
          const viewer = page.getByTestId("review-workspace")
          await webExpect(
            viewer.getByRole("status").filter({ hasText: "Historical registered changes" }),
          ).toBeVisible()
          await webExpect(viewer.locator('[data-path="foreign.ts"]')).toHaveCount(0)
          const second = viewer.locator('[data-path="b-owned.ts"] .rw-file-go')
          await second.click()
          await webExpect(second).toHaveAttribute("aria-current", "true")
          await webExpect(viewer.getByText('"registered-b"', { exact: true }).first()).toBeVisible()
          await webExpect(viewer.getByText('"unregistered"', { exact: true })).toHaveCount(0)
          await viewer.getByRole("button", { name: "Read this version of b-owned.ts" }).click()
          await webExpect(viewer.getByRole("region", { name: "Full file" })).toBeVisible()
          await webExpect(viewer.getByText('"registered-b"', { exact: true }).first()).toBeVisible()
          expect(await repo.git(["rev-parse", "HEAD"])).toBe(head)
          expect(await Bun.file(record).text()).toBe(JSON.stringify([recorded]))
        } finally {
          await browser.close()
        }
      } finally {
        await app.stop()
      }
    } finally {
      repo.cleanup()
    }
  },
)
