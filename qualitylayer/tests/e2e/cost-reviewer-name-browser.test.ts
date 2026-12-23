import { expect, test } from "bun:test"
import { join } from "node:path"
import { reviewCalls } from "../../src/core/cost/reviews.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const stream = JSON.stringify({
  type: "turn.completed",
  usage: { input_tokens: 120_000, cached_input_tokens: 80_000, output_tokens: 6_000 },
})

test("the Cost panel names the agent that reviewed the Plan", async () => {
  const repo = await tmpRepo()
  const trace = await runAgent(repo, "name the reviewer in the cost panel", { gate: leaveAtPlan })
  const server = await startCockpit(repo)
  const chrome = findChrome()
  if (chrome === null) throw new Error("Chrome is required")
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  try {
    const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
    const id = tasks[0]?.id ?? ""
    const runtime = join(
      repo.home,
      ".qualitylayer/projects",
      id.split("~")[0] ?? "",
      "tasks",
      trace.taskSlug,
    )
    const started = Date.now() - 60_000
    const review = {
      type: "qualitylayer-review-cost",
      id: `cross-plan-${started}`,
      point: "plan",
      by: "codex",
      name: "Codex",
      model: "gpt-6.1-sol",
      started,
      ended: started + 30_000,
      parent: null,
      missing: false,
      calls: reviewCalls("codex", "gpt-6.1-sol", stream, started + 30_000),
    }
    await Bun.write(join(runtime, "review-costs.ndjson"), `${JSON.stringify(review)}\n`)
    const cost = (await server.json(`/api/tasks/${encodeURIComponent(id)}/cost`)).cost as {
      helpers: { label: string }[]
    }
    expect(cost.helpers.map((h) => h.label)).toContain("Second opinion · Codex")

    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
    )
    await page.waitFor("document.querySelector('[data-testid=\"task-view\"]')")
    const costButton = 'button[aria-label="Cost"]'
    const more = "[data-testid=task-more]"
    await page.waitFor(`document.querySelector('${costButton}, ${more}')`)
    if (await page.evaluate<boolean>(`!!document.querySelector('${costButton}')`)) {
      await page.click(costButton)
    } else {
      await page.click(more)
      const item =
        "[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(item => item.textContent.trim() === 'What it cost')"
      await page.waitFor(item)
      await page.evaluate(`${item}.click()`)
    }
    await page.waitFor("document.querySelector('[data-testid=\"cost-steps\"]')")
    const collapsed = await page.evaluate<boolean>(
      "(() => {const button=[...document.querySelectorAll('[data-testid=\"cost-steps\"] button')].find(button=>button.textContent.trim().startsWith('Plan'));button.setAttribute('data-cost-plan','true');return button.getAttribute('aria-expanded')==='false'})()",
    )
    if (collapsed) await page.click('[data-cost-plan="true"]')
    await page.waitFor(
      "[...document.querySelectorAll('[data-testid=cost-steps] td')].some(cell=>cell.textContent.startsWith('Second opinion · Codex'))",
    )
    const row = await page.evaluate<string>(
      "[...document.querySelectorAll('[data-testid=cost-steps] td')].find(cell=>cell.textContent.startsWith('Second opinion'))?.closest('tr')?.textContent ?? ''",
    )
    expect(row).toContain("Second opinion · Codex · GPT-6.1 Sol")
    expect(row).toContain("$")
    if (process.env.QUALITYLAYER_SHOT)
      await Bun.write(`${process.env.QUALITYLAYER_SHOT}-cost-reviewer.png`, await page.screenshot())
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})
