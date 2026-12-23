import { expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome, launchChrome, showTaskList } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { writePlanBody } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("a focused Home question toasts once with Answer and its own task stays quiet", async () => {
  await ensureBuilt()
  const chrome = findChrome({ full: true })
  if (chrome === null) throw new Error("Chrome is required for notification verification")
  const repo = await tmpRepo()
  repo.env.CODEX_THREAD_ID = "notice-fixture"
  const start = await repo.run(["task", "start", "choose version output", "--app"])
  await writePlanBody(repo.repo, String(start.json.task))
  const server = await startCockpit(repo)
  const browser = await launchChrome(chrome, { window: { width: 1360, height: 1000 } })
  try {
    const task = ((await server.json("/api/tasks")).tasks as { id: string }[])[0]
    if (task === undefined) throw new Error("The notification fixture has no task")
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(task.id)}`,
    )
    await page.waitFor("document.querySelector('[data-testid=task-view]')")
    await showTaskList(page)
    await page.waitFor("document.querySelector('[data-testid=shell]').dataset.nav==='open'")
    await page.click(".ir-home-nav")
    await page.waitFor("document.querySelector('[data-testid=home]')")
    const ask = (n: number) =>
      repo.run([
        "question",
        "ask",
        "--batch",
        JSON.stringify({
          id: `notice-b${n}`,
          // A third batch in one step says what the earlier answers opened.
          ...(n >= 3 ? { why_another: "the earlier answers opened a new question" } : {}),
          questions: [
            {
              id: `notice-q${n}`,
              question: `Choose output ${n}`,
              choices: [{ label: "Command" }, { label: "App" }],
              recommended: 0,
              points: [n],
            },
          ],
        }),
      ])
    expect((await ask(1)).json.ok).toBe(true)
    await page.waitFor(
      "document.querySelector('[data-sonner-toast]')?.textContent.includes('Answer')",
    )
    expect(
      await page.evaluate<number>("document.querySelectorAll('[data-sonner-toast]').length"),
    ).toBe(1)
    if (process.env.QUALITYLAYER_SHELL_SHOTS) {
      for (const width of [1440, 1024]) {
        await page.viewport(width, 1000)
        await Bun.write(
          join(process.env.QUALITYLAYER_SHELL_SHOTS, `slice-14-notify-${width}.png`),
          await page.screenshot(),
        )
      }
      await page.viewport(1360, 1000)
    }
    const answered = await server.json(
      `/api/tasks/${encodeURIComponent(task.id)}/interaction/turn/answer`,
      { method: "POST", body: JSON.stringify({ id: "notice-q1", batch: "notice-b1", choice: 0 }) },
    )
    expect(answered.ok).toBe(true)
    await page.evaluate(
      "[...document.querySelectorAll('[data-sonner-toast] button')].find(b=>b.textContent==='Answer').click();true",
    )
    await page.waitFor("document.querySelector('[data-testid=task-view]')")
    await page.waitFor("!document.querySelector('[data-sonner-toast]')")
    expect((await ask(2)).json.ok).toBe(true)
    await page.waitFor("document.body.textContent.includes('Choose output 2')")
    expect(
      await page.evaluate<number>("document.querySelectorAll('[data-sonner-toast]').length"),
    ).toBe(0)
    expect(
      (
        await server.json(`/api/tasks/${encodeURIComponent(task.id)}/interaction/turn/answer`, {
          method: "POST",
          body: JSON.stringify({ id: "notice-q2", batch: "notice-b2", choice: 0 }),
        })
      ).ok,
    ).toBe(true)
    await page.waitFor("!document.querySelector('[data-testid=question-batch]')")
    await page.evaluate(
      "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
    )
    await page.evaluate(
      `window.__notices=[];window.Notification=class {static permission='granted';constructor(title,options){window.__notices.push({title,...options})}};true`,
    )
    await browser.open("about:blank")
    expect(
      await page.evaluate<boolean>("document.visibilityState==='hidden' && !document.hasFocus()"),
    ).toBe(true)
    expect((await ask(3)).json.ok).toBe(true)
    await page.waitFor("window.__notices.length>0")
    expect(await page.evaluate<number>("window.__notices.length")).toBe(1)
    expect((await ask(3)).json.ok).toBe(true)
    await page.waitFor("document.body.textContent.includes('Choose output 3')")
    expect(await page.evaluate<number>("window.__notices.length")).toBe(1)
    expect(
      await page.evaluate<number>("document.querySelectorAll('[data-sonner-toast]').length"),
    ).toBe(0)
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})

test("browser notification permission is requested in Settings", async () => {
  await ensureBuilt()
  const chrome = findChrome({ full: true })
  if (!chrome) throw new Error("Chrome is required for release verification")
  const repo = await tmpRepo()
  let cockpit: Awaited<ReturnType<typeof startCockpit>> | null = null
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  try {
    const start = await repo.run(["task", "start", "add a --version flag"])
    await writePlanBody(repo.repo, String(start.json.task))
    cockpit = await startCockpit(repo)
    const id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id ?? ""
    await browser.notificationPermission(cockpit.base, "prompt")
    const page = await browser.open(
      `${cockpit.base}/?token=${cockpit.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
    )
    await page.waitFor("document.querySelector('[data-testid=interaction-workspace]')")
    await page.evaluate("location.hash='#/settings/notifications';true")
    await page.waitFor(
      "document.querySelector('[data-testid=notifications] .q-link')?.textContent==='Allow them in this browser'",
    )
    await browser.notificationPermission(cockpit.base, "granted")
    await page.click("[data-testid=notifications] .q-link")
    await page.waitFor(
      "document.querySelector('[data-testid=notifications] [role=status]')?.textContent.includes('Allowed in this browser')",
    )
    expect(await page.evaluate<string>("Notification.permission")).toBe("granted")
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await cockpit?.kill()
    repo.cleanup()
  }
})
