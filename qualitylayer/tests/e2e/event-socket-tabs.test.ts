import { expect, test } from "bun:test"
import { findChrome, launchChrome, type Page } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("seven artifact pages retain push updates without blocking ordinary HTTP reads", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  const started = await repo.run(["task", "start", "inspect several artifacts"])
  expect(started.json.ok).toBe(true)
  await seedPlanWithArtifact(repo, String(started.json.task))
  const server = await startCockpit(repo)
  const chrome = findChrome()
  if (!chrome) throw new Error("The multi-tab resource witness requires the isolated test browser")
  const browser = await launchChrome(chrome, { window: { width: 1360, height: 900 } })
  const pages: Page[] = []
  try {
    const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
    const task = tasks[0]
    if (!task) throw new Error("The owned fixture has no task")
    const url = `${server.base}/?token=${server.token}&in=browser#/task/${encodeURIComponent(task.id)}/${encodeURIComponent("artifacts/builder-editor.html")}`
    for (let n = 0; n < 7; n++) {
      const page = await browser.open(url)
      pages.push(page)
      await page.waitFor(
        "document.querySelector('[data-testid=artifact-page-frame]')?.getAttribute('srcdoc')?.includes('The editor while a published agent is edited')",
      )
    }
    const last = pages.at(-1)
    if (!last) throw new Error("No artifact page was opened")
    await last.waitFor("fetch('/api/viewers').then(r=>r.json()).then(r=>r.tabs===7)")
    const reads = await last.evaluate<{ status: number; ms: number }[]>(`Promise.all(
      ['/api/tasks','/api/config'].map(async path=>{
        const began=performance.now();
        const response=await fetch(path,{signal:AbortSignal.timeout(2000)});
        await response.text();
        return {status:response.status,ms:performance.now()-began};
      })
    )`)
    expect(reads).toHaveLength(2)
    expect(reads.every((read) => read.status === 200 && read.ms < 2000)).toBe(true)
    for (const page of pages) expect(page.errors).toEqual([])
    await browser.close()
    const deadline = Date.now() + 20_000
    let tabs = Number((await server.json("/api/viewers")).tabs)
    while (tabs !== 0 && Date.now() < deadline) {
      await Bun.sleep(20)
      tabs = Number((await server.json("/api/viewers")).tabs)
    }
    expect(tabs).toBe(0)
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
}, 90_000)
