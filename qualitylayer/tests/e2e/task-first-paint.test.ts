import { expect, test } from "bun:test"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("a cold task shows its own title before its document and check detail finishes loading", async () => {
  const repo = await tmpRepo()
  await runAgent(repo, "open a large task promptly", { gate: leaveAtPlan })
  const server = await startCockpit(repo)
  const tasks = (await server.json("/api/tasks")).tasks as { id: string; title: string }[]
  const task = tasks[0]
  if (!task) throw new Error("the task is missing")
  const chrome = findChrome()
  if (chrome === null) throw new Error("Chrome is required")
  const browser = await launchChrome(chrome, { window: { width: 390, height: 900 } })
  try {
    const page = await browser.open(`${server.base}/?token=${server.token}`)
    await page.waitFor(
      "[...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Open QualityLayer') || document.querySelector('[data-testid=\"home\"]')",
    )
    await page.evaluate(
      "[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Open QualityLayer')?.click()",
    )
    await page.waitFor("document.querySelector('[data-testid=\"home\"]')")
    await page.evaluate(
      `(() => {const original=window.fetch;window.fetch=async (...args)=>{if(String(args[0]).endsWith(${JSON.stringify(`/api/tasks/${encodeURIComponent(task.id)}`)}))await new Promise(resolve=>setTimeout(resolve,2000));return original(...args)}})()`,
    )
    await page.evaluate(
      `location.hash=${JSON.stringify(`#/task/${encodeURIComponent(task.id)}/01-plan.md`)}`,
    )
    await page.waitFor(
      `document.querySelector('[data-testid="task-loading"]')?.textContent.includes(${JSON.stringify(task.title)})`,
      1000,
    )
    expect(
      await page.evaluate<string | null>(
        "document.querySelector('[data-testid=\"task-loading\"]').getAttribute('aria-busy')",
      ),
    ).toBe("true")
    await page.waitFor("document.querySelector('[data-testid=\"task-view\"]')")
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})
