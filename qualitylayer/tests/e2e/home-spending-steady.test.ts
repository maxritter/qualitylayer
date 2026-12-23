// A recorded cost must stay hidden while SSE updates Home's task list.

import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

const SPENDING = "[data-testid=home-spending], [data-testid=interaction-home-facts]"

test("Home never flashes recorded spending when the task list changes", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  await runAgent(repo, "add a --version flag", { stopAt: "stop:implement" })
  const now = Date.now()
  const cost = join(repo.home, ".qualitylayer", "cost")
  await mkdir(cost, { recursive: true })
  await Bun.write(
    join(cost, `${new Date(now).toISOString().slice(0, 7)}.ndjson`),
    `${JSON.stringify({
      call: "priced",
      taskId: "p~priced",
      title: "Priced task",
      usd: 18.26,
      at: now,
      model: "priced-model",
      input: 1_000,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    })}\n`,
  )
  const server = await startCockpit(repo)
  const executable = findChrome()
  expect(executable).not.toBeNull()
  const browser = await launchChrome(executable as string, {
    window: { width: 1280, height: 900 },
  })
  try {
    const page = await browser.open(`${server.base}/?token=${server.token}`)
    await page.waitFor(
      "document.querySelector('[data-testid=home]')||[...document.querySelectorAll('button')].some(b=>b.textContent==='Open QualityLayer')",
    )
    await page.evaluate(
      "[...document.querySelectorAll('button')].find(b=>b.textContent==='Open QualityLayer')?.click();true",
    )
    await page.waitFor("document.querySelector('[data-testid=home]')")
    await page.waitFor("document.querySelectorAll('[data-testid=task-item]').length===1")
    // Watch intermediate renders, not just the settled page.
    await page.evaluate(
      `window.__spendShown=0;new MutationObserver(()=>{if(document.querySelector(${JSON.stringify(SPENDING)})!==null||document.querySelector('[data-testid=home]')?.textContent.includes('$'))window.__spendShown++}).observe(document.body,{subtree:true,childList:true});true`,
    )
    const started = await repo.run(["task", "start", "another task entirely"], {
      env: { CODEX_THREAD_ID: "home-spending-steady" },
    })
    expect(started.code).toBe(0)
    await page.waitFor("document.querySelectorAll('[data-testid=task-item]').length===2")
    // Let the facts for the new list come back before looking.
    await Bun.sleep(1500)
    expect(await page.evaluate<number>("window.__spendShown")).toBe(0)
    expect(
      await page.evaluate<string>("document.querySelector('[data-testid=home]').innerText"),
    ).not.toContain("$18.26")
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})
