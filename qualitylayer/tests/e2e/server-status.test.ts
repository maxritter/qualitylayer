import { expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome, launchChrome, skipAppTour } from "../helpers/chrome.ts"
import { readLockFile, startCockpit } from "../helpers/cockpit.ts"
import { present } from "../helpers/present"
import { BINARY, ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"
import { answerHereInstead } from "../release/person-actions.ts"

test("an idle App reports its stopped server and follows a restarted server without losing the task", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  repo.env.CODEX_THREAD_ID = "server-status-fixture"
  // The person already chose to answer in the agent, so the task starts without the one-time place
  // question ("Where do you want to answer and approve?").
  await Bun.write(
    join(repo.home, ".qualitylayer", "config.json"),
    JSON.stringify({ answers: "terminal", answerPlaceChosen: true }),
  )
  const started = await repo.run(["task", "start", "reconnect the App"])
  const slug = String(started.json.task)
  const app = await startCockpit(repo)
  const id = present(
    ((await app.json("/api/tasks")).tasks as { id: string }[])[0],
    "the first task",
  ).id
  const browser = await launchChrome(present(findChrome(), "a Chrome install"), {
    window: { width: 1280, height: 900 },
    env: repo.env,
  })
  let restarted: ReturnType<typeof Bun.spawn> | null = null
  try {
    const page = await browser.open(`${app.base}/?in=app&token=${app.token}#/home`)
    await skipAppTour(page)
    await page.waitFor("document.querySelector('[data-testid=home]')")
    await app.kill()
    await page.waitFor("document.querySelector('[data-testid=server-down]')", 5000)
    if (process.env.QUALITYLAYER_DOCS_SHOTS)
      await Bun.write(
        join(process.env.QUALITYLAYER_DOCS_SHOTS, "server-down-1280.png"),
        await page.screenshot(),
      )
    restarted = Bun.spawn([BINARY, "serve", "--port", String(app.port)], {
      cwd: repo.repo,
      env: repo.env,
      stdout: "ignore",
      stderr: "ignore",
    })
    for (let n = 0; n < 100; n++) {
      const lock = await readLockFile(repo)
      if (lock?.pid === restarted.pid) break
      await Bun.sleep(50)
    }
    await page.waitFor("!document.querySelector('[data-testid=server-down]')", 10000)
    const asked = await repo.run([
      "question",
      "ask",
      "--task",
      slug,
      "--batch",
      JSON.stringify({
        id: "after-restart",
        questions: [
          {
            id: "restart-q",
            question: "Did the restarted server reach you?",
            choices: [{ label: "Yes" }, { label: "No" }],
            recommended: 0,
            points: [],
          },
        ],
      }),
    ])
    expect(asked.json.ok).toBe(true)
    await page.evaluate(
      `location.hash=${JSON.stringify(`#/task/${encodeURIComponent(id)}/01-plan.md`)}`,
    )
    await answerHereInstead(page)
    await page.waitFor(
      "document.querySelector('[data-testid=question-batch]')?.textContent.includes('Did the restarted server reach you?')",
    )
    if (process.env.QUALITYLAYER_DOCS_SHOTS)
      await Bun.write(
        join(process.env.QUALITYLAYER_DOCS_SHOTS, "server-restarted-1280.png"),
        await page.screenshot(),
      )
    expect(page.errors.filter((error) => !/net::ERR_|Failed to load resource/.test(error))).toEqual(
      [],
    )
  } finally {
    await browser.close()
    restarted?.kill()
    if (restarted) await restarted.exited
    await app.kill()
    repo.cleanup()
  }
})
