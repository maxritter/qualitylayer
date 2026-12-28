import { afterEach, expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import type { TaskDetail } from "../../src/ui/api.ts"
import { stepDocumentOf } from "../../src/ui/step-page/document.ts"
import { planPreparation } from "../../src/ui/step-page/state-preparation.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const chrome = findChrome()
const skip = chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1"
const proof = process.env.QUALITYLAYER_APPROVED_STEP_PROOF_DIR
let repo: TmpRepo | undefined
let cockpit: Cockpit | undefined

afterEach(async () => {
  await cockpit?.kill()
  repo?.cleanup()
})

test.skipIf(skip)(
  "a current Plan before its first draft makes no failing document reads and shows the request until writing starts",
  async () => {
    await ensureBuilt()
    repo = await tmpRepo()
    const trace = await runAgent(repo, "Write the first Plan", { stopAt: "plan" })
    const folder = taskFolder(repo.repo, trace.taskSlug)
    // The Plan file is the task's identity from its start: its sections are still the template's.
    const scaffold = await Bun.file(join(folder, "01-plan.md")).text()
    expect(scaffold).toContain("<!-- fill:")
    cockpit = await startCockpit(repo)
    const id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id
    if (!id) throw new Error("The App lists no fixture task")
    const task = (await cockpit.json(`/api/tasks/${encodeURIComponent(id)}`)).task as TaskDetail
    const initial = stepDocumentOf(task, "plan")
    if (planPreparation(task, initial) === undefined)
      throw new Error(
        `Initial producer Plan was treated as content: ${JSON.stringify({ body: initial?.markdown, items: task.items, answered: task.answeredQuestions })}`,
      )
    const browser = await launchChrome(chrome as string, { window: { width: 1100, height: 900 } })
    try {
      const page = await browser.open(
        `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/01-plan.md`,
      )
      await page.waitFor(
        "document.querySelector('[data-testid=step-page][data-step=plan]')?.textContent.includes('The Plan opens here when it is ready.')",
      )
      await page.waitFor(
        "document.querySelector('[data-testid=step-page] [data-testid=original-request]')",
      )
      if (
        await page.evaluate(
          "document.querySelector('[data-testid=sidebar-button]')?.getAttribute('aria-label')?.endsWith('Show the agent and files')",
        )
      )
        await page.click('[data-testid="sidebar-button"]')
      for (const [width, dark] of [
        [1440, false],
        [1024, true],
      ] as const) {
        await page.viewport(width, 900)
        const theme = dark ? "dark" : "light"
        await cockpit.json("/api/config", { method: "PUT", body: JSON.stringify({ theme }) })
        await page.reload()
        await page.waitFor(
          `document.documentElement.dataset.theme===${JSON.stringify(theme)} && document.querySelector("[data-testid=step-page] [data-testid=original-request]")`,
        )
        expect(
          await page.evaluate(`(() => {
            const rows = document.querySelector("[data-testid=interaction-topbar]").getBoundingClientRect()
            const request = document.querySelector("[data-testid=step-page] [data-testid=original-request]").getBoundingClientRect()
            return request.left >= rows.left && rows.bottom <= request.top
          })()`),
        ).toBe(true)
        if (proof) {
          await mkdir(proof, { recursive: true })
          await Bun.write(
            join(proof, `saved-request-${width}-${dark ? "dark" : "light"}.png`),
            await page.screenshot(),
          )
        }
      }
      await page.evaluate("document.querySelector('#original-request summary').focus()")
      await page.press("Enter")
      await page.waitFor(
        "document.querySelector('#original-request details[open] pre')?.textContent.includes('Write the first Plan')",
      )
      await page.press("Enter")
      await page.waitFor("!document.querySelector('#original-request details[open]')")
      expect(page.errorEvents).toEqual([])
      // A first section written is no draft to read yet: the page still says what the agent does.
      await Bun.write(
        join(folder, "01-plan.md"),
        scaffold.replace(
          "## Summary\n\n",
          "## Summary\n\nThe command prints the package version.\n\n",
        ),
      )
      await page.waitFor("!document.querySelector('[data-testid=original-request]')")
      expect(await page.evaluate("!document.querySelector('[data-testid=stop-document]')")).toBe(
        true,
      )
      expect(page.errorEvents).toEqual([])
    } finally {
      await browser.close()
    }
  },
)
