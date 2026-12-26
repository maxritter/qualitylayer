import { afterEach, expect, test } from "bun:test"
import { findChrome, launchChrome, skipAppTour } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { present } from "../helpers/present"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let server: Cockpit | null = null
afterEach(async () => {
  await server?.kill()
  server = null
  repo?.cleanup()
})
test("Home paints without reading aggregate or per-task costs and stays quiet while idle", async () => {
  const began = Date.now()
  repo = await tmpRepo()
  console.info(`Home cost ${Date.now() - began}ms: starting scripted task`)
  await runAgent(repo, "prove home cost refresh", { build: true })
  console.info(`Home cost ${Date.now() - began}ms: scripted task complete; starting server`)
  server = await startCockpit(repo)
  const tasks = (await server.json("/api/tasks")).tasks as {
    id: string
    project: string
    slug: string
  }[]
  const task = tasks[0]
  expect(task).toBeDefined()
  console.info(`Home cost ${Date.now() - began}ms: server ready; starting browser`)
  const chrome = findChrome()
  expect(chrome).not.toBeNull()
  const browser = await launchChrome(present(chrome, "a Chrome install"), {
    window: { width: 1280, height: 900 },
  })
  try {
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task?.id ?? "")}`,
    )
    await page.waitFor("document.querySelector('[data-testid=task-view]')")
    const taskCost = `/api/tasks/${encodeURIComponent(task?.id ?? "")}/cost`
    const deadline = Date.now() + 20_000
    while (!page.requests.some((url) => url.includes(taskCost))) {
      if (Date.now() > deadline) throw new Error("The task's initial cost read did not start")
      await Bun.sleep(20)
    }
    // The task page reads its cost again whenever its files move (a late file event after the
    // scripted build), and such a read can go out just as the page leaves for Home. Each read is
    // marked with whether the task page was still showing when it went out, so only Home's count.
    await page.evaluate(`(() => {
      const sent = (window.__costTestSent = [])
      const real = window.fetch
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        sent.push({ url, task: document.querySelector("[data-testid=task-view]") !== null })
        return real.call(window, input, init)
      }
      return true
    })()`)
    await page.evaluate("location.hash='#/';true")
    await skipAppTour(page)
    await page.waitFor("document.querySelector('[data-testid=home]')")
    const painted = page.requests.length
    expect(
      await page.evaluate<boolean>(
        "!document.querySelector('[data-testid=home]').textContent.includes('$')",
      ),
    ).toBe(true)
    const isCost = (url: string) =>
      url.includes("/api/interaction/shell/home") || /\/cost(?:\?|$)/.test(url)
    const homeReads = async () =>
      (
        await page.evaluate<string[]>(
          "window.__costTestSent.filter((sent) => !sent.task).map((sent) => sent.url)",
        )
      ).filter(isCost)
    expect(await homeReads()).toEqual([])
    await Bun.sleep(4000)
    expect(await homeReads()).toEqual([])
    expect(page.requests.slice(painted).filter(isCost)).toEqual([])
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
  }
})
