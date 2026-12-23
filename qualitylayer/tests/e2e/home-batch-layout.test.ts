import { expect, test } from "bun:test"
import { join } from "node:path"
import { findChrome, launchChrome, skipAppTour } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { seedLegacyHomeBatch } from "../helpers/legacyHomeBatch.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"
import { answerHereInstead } from "../release/person-actions.ts"

// On the Windows nightly the two legacy cases took 26 to 28 s each and the file took 113 s, so the
// first case, which also builds the binary and starts the first browser, took about 60 s: the whole
// of macOS's 60 s budget. Windows gets the 180 s every test without a budget of its own has there.
const budget = process.platform === "win32" ? 180_000 : 60_000

test(
  "a fresh QL task has its named sidebar entry and its Plan step page before its first question",
  async () => {
    await ensureBuilt()
    const repo = await tmpRepo()
    repo.env.CODEX_THREAD_ID = "startup-browser-owner"
    // The person already chose to answer in the agent, so the task starts without the one-time place
    // question ("Where do you want to answer and approve?") that a first task in an agent asks.
    await Bun.write(
      join(repo.home, ".qualitylayer", "config.json"),
      JSON.stringify({ answers: "terminal", answerPlaceChosen: true }),
    )
    let server: Awaited<ReturnType<typeof startCockpit>> | undefined
    let browser: Awaited<ReturnType<typeof launchChrome>> | undefined
    try {
      const created = (
        await repo.run([
          "task",
          "start",
          "Add CSV export for the activity report",
          "--title",
          "Activity report export",
        ])
      ).json
      expect(created).toMatchObject({ ok: true, phase: "plan", created: true })
      server = await startCockpit(repo)
      const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
      expect(tasks).toHaveLength(1)
      expect((await server.json("/api/home-questions")).questions).toEqual([])
      const chrome = findChrome()
      if (!chrome) throw new Error("Chrome is required for startup proof")
      browser = await launchChrome(chrome, { window: { width: 1280, height: 900 }, env: repo.env })
      const page = await browser.open(
        `${server.base}/?token=${server.token}#/task/${encodeURIComponent(tasks[0]?.id ?? "")}/01-plan.md`,
      )
      await page.waitFor(
        "document.querySelector('[data-testid=sidebar]')?.textContent.includes('Activity report export') && document.querySelector('[data-testid=step-quiet]') && document.querySelector('[data-testid=task-view]')?.textContent.includes('CSV export') && document.querySelector('.ir-inline-steps .q-tab[aria-current=step]')?.textContent.trim()==='Plan'",
      )
      expect(
        await page.evaluate<number>(
          "document.querySelectorAll('[data-testid=question-batch]').length",
        ),
      ).toBe(0)
      expect(
        await page.evaluate<boolean>(
          "Boolean(document.querySelector('[data-testid=pending-request]'))",
        ),
      ).toBe(false)
      expect(
        (
          await repo.run([
            "question",
            "ask",
            "--batch",
            JSON.stringify({
              id: "initial",
              questions: [
                {
                  id: "format",
                  question: "Which export format?",
                  choices: ["CSV", "JSON"],
                  recommended: 0,
                  points: [],
                },
              ],
            }),
          ])
        ).json.ok,
      ).toBe(true)
      await answerHereInstead(page)
      await page.waitFor(
        "document.querySelector('[data-testid=question-batch]')?.textContent.includes('Which export format?')",
      )
      await page.evaluate("window.location.hash='#/'")
      // Home's automatic tour starts once Home has loaded and moves the page away; Home is read after it.
      await skipAppTour(page)
      const homeRow = `[data-testid=needs-you] [data-testid=home-task][data-task-id=${JSON.stringify(tasks[0]?.id ?? "")}]`
      // Home is read only once it and its row both stand (the row can be drawn a frame before Home).
      await page.waitFor(
        `document.querySelector('[data-testid=home]') && document.querySelector(${JSON.stringify(homeRow)})`,
      )
      expect(
        await page.evaluate<string>("document.querySelector('[data-testid=home]').textContent"),
      ).not.toContain("Which export format?")
      expect(
        await page.evaluate<number>(
          "document.querySelectorAll('[data-testid=home] [data-testid=question-batch], [data-testid=home] textarea').length",
        ),
      ).toBe(0)
      await page.click(homeRow)
      await answerHereInstead(page)
      await page.waitFor(
        "document.querySelector('[data-testid=question-batch]')?.textContent.includes('Which export format?')",
      )
      expect(await page.evaluate<string>("window.location.hash")).toContain(
        encodeURIComponent(tasks[0]?.id ?? ""),
      )
      await page.click("[data-testid=batch-choice]")
      await page.waitFor(
        "!document.querySelector('[data-testid=question-batch]') && document.querySelector('[data-testid=step-quiet]')?.getBoundingClientRect().height>0 && document.querySelector('[data-testid=task-view]')?.textContent.includes('CSV export')",
      )
      expect(
        await page.evaluate<boolean>(
          "document.querySelector('[data-testid=document-workspace][data-full-size=false] [data-testid=step-quiet]')?.getBoundingClientRect().height>0",
        ),
      ).toBe(true)
      expect((await server.json("/api/home-questions")).questions).toEqual([])
      expect((await repo.run(["question", "poll"])).json.answered_meanwhile).toContainEqual(
        expect.objectContaining({ id: "format", choice: "CSV" }),
      )
      expect(page.errors).toEqual([])
    } finally {
      await browser?.close()
      await server?.kill()
      repo.cleanup()
    }
  },
  budget,
)

for (const width of [390, 1280])
  test(
    `legacy taskless questions remain intact without Home forms at ${width}px`,
    async () => {
      await ensureBuilt()
      const repo = await tmpRepo()
      const batch = {
        id: "home-retained",
        questions: [1, 2, 3].map((n) => ({
          id: `q${n}`,
          question: `Which support bundle setting ${n}?`,
          choices: ["Diagnostics and logs", "Diagnostics only"],
          recommended: 0,
          points: [],
        })),
      }
      await seedLegacyHomeBatch(repo, batch)
      const server = await startCockpit(repo)
      const project = ((await server.json("/api/projects")).projects as { id: string }[])[0]
      if (!project) throw new Error("No registered fixture project")
      const before = await server.json(`/api/interaction/turn/home/${project.id}`)
      const browser = await launchChrome(findChrome() as string, {
        window: { width, height: 900 },
        env: repo.env,
      })
      try {
        const page = await browser.open(`${server.base}/?token=${server.token}`)
        // Home's automatic tour starts once Home has loaded and moves the page away; Home is read after it.
        await skipAppTour(page)
        await page.waitFor(
          "document.querySelector('[data-testid=first-run],[data-testid=fresh-home]') || document.querySelector('[data-testid=home]') || document.querySelector('button.q-btn.primary.end')",
        )
        if (await page.evaluate("Boolean(document.querySelector('button.q-btn.primary.end'))"))
          await page.click("button.q-btn.primary.end")
        await page.waitFor(
          "document.querySelector('[data-testid=first-run],[data-testid=fresh-home]') || document.querySelector('[data-testid=home]')",
        )
        expect(
          await page.evaluate<number>(
            "document.querySelectorAll('[data-testid=question-batch], [data-testid=home-question], textarea:not([data-testid=quick-task] textarea)').length",
          ),
        ).toBe(0)
        expect(await page.evaluate<string>("document.body.textContent")).not.toContain(
          "Which support bundle setting",
        )
        expect(
          await page.evaluate<boolean>(
            "Boolean(document.querySelector('[data-testid=home-question-nav], [data-testid=pending-request]'))",
          ),
        ).toBe(false)
        expect((await server.json("/api/home-questions")).questions).toHaveLength(1)
        expect(await server.json(`/api/interaction/turn/home/${project.id}`)).toEqual(before)
        expect(page.errors).toEqual([])
      } finally {
        await browser.close()
        await server.kill()
        repo.cleanup()
      }
    },
    budget,
  )
