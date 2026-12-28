// Where the agent asks in its own window, the App's page says so in words a person can see, and has
// nothing to press: the size on screen is measured, because a style once hid the line.

import { expect, test } from "bun:test"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { writePlanBody } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

const SEEN = (selector: string, words: string) =>
  `[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => {
    const box = el.getBoundingClientRect()
    return el.textContent.trim() === ${JSON.stringify(words)} && box.width > 40 && box.height > 8
  })`
const BUTTON = (words: string) =>
  `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === ${JSON.stringify(words)})`

test("a question and an approval the agent asks for itself say where to go, visibly, with nothing to press", async () => {
  await ensureBuilt()
  const chrome = findChrome()
  if (!chrome) throw new Error("The check needs Chrome.")
  const repo = await tmpRepo()
  repo.env.CODEX_THREAD_ID = "asked-there"
  const slug = String((await repo.run(["task", "start", "count notes", "--terminal"])).json.task)
  await writePlanBody(repo.repo, slug, TASK_PLAN, TASK_PLAN_AGENTS)
  const ask = { id: "q1", question: "Which format?", choices: ["CSV", "JSON"], recommended: 0 }
  expect((await repo.run(["question", "ask", JSON.stringify(ask)])).json.ok).toBe(true)
  const server = await startCockpit(repo)
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  try {
    const row = ((await server.json("/api/tasks")).tasks as { id: string }[])[0]
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(row?.id ?? "")}/01-plan.md`,
    )
    await page.waitFor(SEEN(".sp-outside", "Answer in Codex"), 15000)
    await page.waitFor(SEEN("[data-testid=task-ask] .tb-ask-words", "A question in Codex"), 15000)
    expect(await page.evaluate(BUTTON("Choose this"))).toBe(false)

    expect((await repo.run(["question", "cancel", "--id", "q1"])).json.ok).toBe(true)
    expect((await repo.run(["plan", "draft"])).json.ok).toBe(true)
    expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
    await page.waitFor(SEEN(".sp-outside", "Approve in Codex"), 15000)
    expect(await page.evaluate(BUTTON("Approve Plan"))).toBe(false)
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
}, 180000)
