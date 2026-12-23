import { expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("expanded real usage stays scrollable in the Cost dialog at desktop and phone widths", async () => {
  const repo = await tmpRepo()
  const trace = await runAgent(repo, "inspect a large cost record", { gate: leaveAtPlan })
  const server = await startCockpit(repo)
  const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
  const id = tasks[0]?.id ?? ""
  const runtime = join(
    repo.home,
    ".qualitylayer/projects",
    id.split("~")[0] ?? "",
    "tasks",
    trace.taskSlug,
  )
  await Bun.write(
    join(runtime, "cost-sessions.json"),
    JSON.stringify([{ agent: "claude-code", id: "cost-parent", at: 1 }]),
  )
  const project = join(repo.home, ".claude/projects/-repo")
  const checkout = await repo.git(["rev-parse", "--show-toplevel"])
  const sample = (
    await Bun.file(join(import.meta.dir, "../fixtures/bigdata-cost/slice-first.jsonl")).text()
  )
    .trim()
    .split("\n")
  for (let index = 0; index <= 51; index++) {
    const rows = sample
      .map((line) => {
        const row = JSON.parse(line)
        row.cwd = checkout
        const offset = Date.parse(row.timestamp) - Date.parse("2026-01-01T00:00:30Z")
        row.timestamp = new Date(Date.parse("2026-01-01T00:00:30Z") + offset * 960).toISOString()
        if (row.message?.model) row.message.model = "unpriced-test-model"
        if (row.type === "user")
          row.message.content = `qualitylayer progress j${index}-large "working"`
        if (row.message?.id) row.message.id = `${index}-${row.message.id}`
        return JSON.stringify(row)
      })
      .join("\n")
    await Bun.write(
      index === 0
        ? join(project, "cost-parent.jsonl")
        : join(project, "cost-parent/subagents", `agent-${index}.jsonl`),
      rows,
    )
  }
  const priced = await server.json(`/api/tasks/${encodeURIComponent(id)}/cost`)
  const reported = priced.cost as { helpers: unknown[] }
  expect(reported.helpers).toHaveLength(51)
  const chrome = findChrome()
  if (chrome === null) throw new Error("Chrome is required")
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  try {
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
    )
    await page.waitFor("document.querySelector('[data-testid=\"task-view\"]')")
    for (const width of [1440, 390])
      for (const theme of ["light", "dark"]) {
        await page.viewport(width, 900)
        await page.evaluate(
          `document.documentElement.dataset.theme='${theme}';document.documentElement.classList.toggle('dark',${theme === "dark"})`,
        )
        if (width === 390) {
          await page.click('[aria-label="More"]')
          await page.waitFor("document.querySelector('[role=menuitem]')")
          await page.evaluate(
            "[...document.querySelectorAll('[role=menuitem]')].find(item=>item.textContent==='What it cost').setAttribute('data-cost-menu','true')",
          )
          await page.click('[data-cost-menu="true"]')
        } else await page.click('button[aria-label="Cost"]')
        await page.waitFor("document.querySelector('[data-testid=\"cost-steps\"]')")
        const collapsed = await page.evaluate<boolean>(
          "(() => {const button=[...document.querySelectorAll('[data-testid=\"cost-steps\"] button')].find(button=>button.textContent.trim().startsWith('Plan'));button.setAttribute('data-cost-plan','true');return button.getAttribute('aria-expanded')==='false'})()",
        )
        if (collapsed) await page.click('[data-cost-plan="true"]')
        await page.evaluate(
          "[...document.querySelectorAll('[data-testid=\"cost-steps\"] button')].find(button=>button.textContent.includes('Show all')).setAttribute('data-cost-expand','true')",
        )
        await page.click('[data-cost-expand="true"]')
        await page.waitFor("document.querySelectorAll('[data-testid=cost-steps] tr').length>=51")
        await page.evaluate(
          "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
        )
        const measured = await page.evaluate<{
          top: number
          bottom: number
          left: number
          right: number
          tableLeft: number
          tableRight: number
          scrollWidth: number
          clientWidth: number
          scrollHeight: number
          clientHeight: number
          overflow: string
        }>(`(() => {
        const panel=document.querySelector('[data-testid="cost-panel"]').closest('[data-slot="popover-content"],[data-slot="dialog-content"]');
        const rect=panel.getBoundingClientRect();
        const table=document.querySelector('[data-testid="cost-steps"]').getBoundingClientRect();
        return {top:rect.top,bottom:rect.bottom,left:rect.left,right:rect.right,tableLeft:table.left,tableRight:table.right,scrollWidth:panel.scrollWidth,clientWidth:panel.clientWidth,scrollHeight:panel.scrollHeight,clientHeight:panel.clientHeight,overflow:getComputedStyle(panel).overflowY};
      })()`)
        if (process.env.QUALITYLAYER_SHOT)
          await Bun.write(
            `${process.env.QUALITYLAYER_SHOT}-cost-${width}-${theme}.png`,
            await page.screenshot(),
          )
        expect(measured.top).toBeGreaterThanOrEqual(0)
        expect(measured.bottom).toBeLessThanOrEqual(900)
        expect(measured.tableLeft).toBeGreaterThanOrEqual(measured.left)
        expect(measured.tableRight).toBeLessThanOrEqual(measured.right)
        expect(measured.scrollWidth).toBeLessThanOrEqual(measured.clientWidth)
        expect(measured.scrollHeight).toBeGreaterThan(measured.clientHeight)
        expect(measured.overflow).toBe("auto")
        await page.evaluate(
          'document.querySelector(\'[data-testid="cost-panel"]\').closest(\'[data-slot="popover-content"],[data-slot="dialog-content"]\').scrollTop=100000',
        )
        expect(
          await page.evaluate<boolean>(
            "document.querySelector('[data-testid=\"cost-total\"]').getBoundingClientRect().bottom <= innerHeight",
          ),
        ).toBe(true)
        await page.press("Escape")
        await page.waitFor(
          "document.querySelector('.ir-cost-dialog')===null && getComputedStyle(document.body).pointerEvents!=='none'",
        )
        await page.waitFor(
          `document.activeElement?.getAttribute('aria-label')===${JSON.stringify(width === 390 ? "More" : "Cost")}`,
          5000,
        )
        expect(
          await page.evaluate<string | null>("document.activeElement?.getAttribute('aria-label')"),
        ).toBe(width === 390 ? "More" : "Cost")
      }
    await page.evaluate("location.hash='#/settings/usage';true")
    await page.waitFor("document.querySelector('[data-testid=\"usage-history\"]')")
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
}, 60000)
