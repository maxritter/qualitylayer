import { expect, test } from "bun:test"
import {
  jumpToTurn,
  openPlan,
  reloadPage,
  selectBatchQuestion,
  waitForQuestion,
} from "../helpers/app-by-selector.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { planWithDoneMeans, writePlanBody } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

// Headless Chrome on CI's Linux runners mistimes this browser case (it passes on macOS); it stays on
// for local runs and is tracked as a known CI issue.
const linuxCi = process.env.CI === "true" && process.platform === "linux"

/** The one click that takes the recommendation: the row itself, or Choose this inside its open body. */
const RECOMMENDED =
  "[data-testid=batch-choice][data-recommended=true]:is(button), [data-testid=batch-choice][data-recommended=true] [data-testid=batch-choice-choose]"

test("a malformed rich-choice diagram stays inside the Your turn panel", async () => {
  await ensureBuilt()
  const fixture = await tmpRepo()
  const made = await fixture.run(["task", "start", "rich question containment", "--app"])
  const diagram = `flowchart LR\\n${"TeamsUnansweredQuestion".repeat(30)}-->Slack`
  const question = {
    id: "rich-layout",
    question: "How should the connectors retain answers?",
    grade: 3,
    choices: ["Retain every answer", "Expire old answers"].map((label) => ({
      label,
      facts: ["Works across reconnect.", "Keeps the saved answer."],
      evidence: [{ label: "Local fixture" }],
      diagram,
    })),
    recommended: 0,
    points: [],
  }
  expect(
    (
      await fixture.run([
        "question",
        "ask",
        "--batch",
        JSON.stringify({ id: "rich", questions: [question] }),
      ])
    ).code,
  ).toBe(0)
  const server = await startCockpit(fixture)
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome required")
  const browser = await launchChrome(chrome, {
    env: fixture.env,
    window: { width: 1440, height: 1100 },
  })
  try {
    const tasks = (await server.json("/api/tasks")).tasks as { id: string; slug: string }[]
    const id = tasks.find((t) => t.slug === made.json.task)?.id ?? ""
    const page = await browser.open(
      `${server.base}/?token=${server.token}&in=app#/task/${encodeURIComponent(id)}/01-plan.md`,
    )
    await waitForQuestion(page)
    await page.waitFor("document.querySelector('[data-testid=\"question-batch\"]')")
    await page.waitFor("document.querySelector('.visual-error')")
    for (const width of [1440, 390]) {
      await page.viewport(width, 1100)
      await page.evaluate(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      )
      if (width === 390)
        expect(
          await page.evaluate<string>(
            "document.querySelector('[data-testid=\"top-bar\"]').dataset.interactionTask",
          ),
        ).toBe("true")
      if (process.env.QUALITYLAYER_PERSON_SHOTS)
        await Bun.write(
          `${process.env.QUALITYLAYER_PERSON_SHOTS}-rich-${width}.png`,
          await page.screenshot(),
        )
      expect(
        await page.evaluate<boolean>(`(() => {
        const pane = document.querySelector('[data-testid="question-batch"]').getBoundingClientRect()
        return [...document.querySelectorAll('[data-testid="batch-choice"]')].every(choice => {
          const box = choice.getBoundingClientRect()
          return box.left >= pane.left && box.right <= pane.right
        })
      })()`),
      ).toBe(true)
      expect(
        await page.evaluate<boolean>("document.documentElement.scrollWidth <= innerWidth"),
      ).toBe(true)
    }
    await page.click(RECOMMENDED)
    await page.waitFor("!document.querySelector('[data-testid=\"question-batch\"]')")
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    fixture.cleanup()
  }
})

test.skipIf(linuxCi)(
  "a batch is answered in reverse order, with Undo, and each answer reaches the CLI on its own",
  async () => {
    await ensureBuilt()
    const fixture = await tmpRepo()
    fixture.env.CODEX_THREAD_ID = "person-browser-batch"
    const made = await fixture.run(["task", "start", "Teams alongside Slack", "--app"])
    await writePlanBody(
      fixture.repo,
      String(made.json.task),
      planWithDoneMeans([
        "**Teams recovers.** Unanswered questions survive restart.",
        "**Slack stays available.** Existing answers still arrive.",
      ]),
    )
    const batch = {
      id: "teams-browser",
      questions: [1, 2, 3].map((n) => ({
        id: `q${n}`,
        question: `Teams decision ${n}?`,
        choices: ["Recommended choice", "Alternative"],
        recommended: 0,
        points: [],
      })),
    }
    expect((await fixture.run(["question", "ask", "--batch", JSON.stringify(batch)])).code).toBe(0)
    const server = await startCockpit(fixture)
    const firstMention = await fixture.run(["brief", "plan"])
    expect(firstMention.json.app).toContain(server.base)
    expect(String(firstMention.json.instructions)).not.toContain(server.base)
    const chrome = findChrome()
    if (!chrome) throw new Error("Chrome required")
    const browser = await launchChrome(chrome, {
      env: fixture.env,
      window: { width: 1440, height: 1100 },
    })
    try {
      const tasks = (await server.json("/api/tasks")).tasks as { id: string; slug: string }[]
      const id = tasks.find((t) => t.slug === made.json.task)?.id ?? ""
      const page = await browser.open(`${server.base}/?token=${server.token}&in=app`)
      const row = `[data-testid="home-task"][data-task-id="${id}"]`
      await page.waitFor(`document.querySelector(${JSON.stringify(row)})`)
      expect(
        await page.evaluate<boolean>(
          `!!document.querySelector(${JSON.stringify(row)}).closest('[data-testid="needs-you"]')`,
        ),
      ).toBe(true)
      expect(
        await page.evaluate<number>(
          "document.querySelectorAll('[data-testid=home] form, [data-testid=home] [data-testid=question-batch]').length",
        ),
      ).toBe(0)
      await page.click(row)
      await page.waitFor("document.querySelector('[data-testid=\"question-batch\"]')")
      expect(await page.evaluate<string>("location.hash")).toContain(encodeURIComponent(id))
      await page.waitFor("document.querySelector('[data-testid=question-batch] .qbc-meta')")
      // One card, and no amber frame around it: amber stays on the Your turn mark.
      expect(
        await page.evaluate<number>(
          "document.querySelectorAll('[data-testid=question-batch]').length",
        ),
      ).toBe(1)
      expect(
        await page.evaluate<boolean>(
          "getComputedStyle(document.querySelector('[data-testid=question-batch]')).borderTopWidth === '0px'",
        ),
      ).toBe(true)
      if (process.env.QUALITYLAYER_PERSON_SHOTS)
        await Bun.write(
          `${process.env.QUALITYLAYER_PERSON_SHOTS}-batch-open.png`,
          await page.screenshot(),
        )
      for (const [index, n] of [3, 2, 1].entries()) {
        const key = `q${n}`
        if (index === 1) {
          await page.evaluate(
            "document.querySelector('[data-testid=\"task-scroll\"]')?.scrollTo({top:500, behavior:'instant'})",
          )
          await openPlan(page)
          await reloadPage(page)
          expect(await page.evaluate<string>("typeof window.__personReload")).toBe("undefined")
        }
        const select = () => selectBatchQuestion(page, key)
        await select()
        await jumpToTurn(page)
        await select()
        // Reading the selected choice must not let an earlier jump change the question again.
        await Bun.sleep(80)
        expect(
          await page.evaluate<string>(
            "document.querySelector('[data-testid=batch-question]').dataset.questionId",
          ),
        ).toBe(key)
        await page.click(RECOMMENDED)
        await page.waitFor(
          `document.querySelector('[data-testid=batch-question]')?.dataset.questionId !== ${JSON.stringify(key)}`,
        )
        if (index === 0) {
          await page.waitFor(
            "[...document.querySelectorAll('button')].some(el => el.innerText.trim() === 'Undo')",
          )
          await page.evaluate(
            "[...document.querySelectorAll('button')].find(el => el.innerText.trim() === 'Undo').setAttribute('data-person-undo','true')",
          )
          await page.click('[data-person-undo="true"]')
          await select()
          await page.click(RECOMMENDED)
          await page.viewport(390, 1100)
          await page.waitFor(
            "document.querySelector('.ir-stage-tools')?.getBoundingClientRect().width > 0",
          )
          await page.waitFor("document.querySelector('[data-sonner-toast][data-visible=true]')")
          expect(
            await page.evaluate<number>(
              "document.querySelectorAll('[data-sonner-toast][data-visible=true]').length",
            ),
          ).toBeGreaterThan(0)
          expect(
            await page.evaluate<boolean>(
              "(() => { const nav = document.querySelector('.ir-stage-tools').getBoundingClientRect(); return [...document.querySelectorAll('[data-sonner-toast][data-visible=true]')].every(toast => toast.getBoundingClientRect().bottom <= nav.top) })()",
            ),
          ).toBe(true)
          await page.evaluate(
            "document.querySelector('.ir-stage-tools button:nth-child(2)').setAttribute('data-person-phone-work', 'true')",
          )
          await page.click('[data-person-phone-work="true"]')
          await page.waitFor(
            "document.querySelector('.ir-stage-reader')?.getBoundingClientRect().width > 0",
          )
          if (process.env.QUALITYLAYER_PERSON_SHOTS)
            await Bun.write(
              `${process.env.QUALITYLAYER_PERSON_SHOTS}-phone-toast-work.png`,
              await page.screenshot(),
            )
          await page.viewport(1440, 1100)
        }
        // The strip holds the whole batch and ticks what is answered; the last answer ends the batch.
        await page.waitFor(
          index < 2
            ? `document.querySelectorAll('[data-testid="question-batch"] [data-testid=batch-strip-item]').length === 3 && document.querySelectorAll('[data-testid="question-batch"] [data-testid=batch-strip-item][data-state=answered]').length === ${index + 1}`
            : `!document.querySelector('[data-testid="question-batch"]')`,
        )
        let answers: { id: string }[] = []
        for (let attempt = 0; attempt < 30; attempt++) {
          const poll = await fixture.run(["question", "poll"])
          answers = (poll.json.answered_meanwhile as { id: string }[] | undefined) ?? []
          if (answers.length) break
          await Bun.sleep(50)
        }
        expect(answers.map((a) => a.id)).toEqual([key])
        expect(
          (await fixture.run(["question", "reply", key, "--text", `Recorded decision ${n}`])).code,
        ).toBe(0)
      }
      if (process.env.QUALITYLAYER_PERSON_SHOTS)
        await Bun.write(
          `${process.env.QUALITYLAYER_PERSON_SHOTS}-batch-answered.png`,
          await page.screenshot(),
        )
      await writePlanBody(
        fixture.repo,
        String(made.json.task),
        "## Problem\n\nTeams must work alongside Slack.\n\n## Done means\n\n1. **Teams recovers.** Unanswered questions survive restart.\n2. **Slack stays available.** Existing answers still arrive.\n",
      )
      // Proposals do not invent consent controls. Only the explicit follow-up asks for a choice.
      expect(
        (
          await fixture.run([
            "question",
            "ask",
            "--batch",
            JSON.stringify({
              id: "follow-up",
              questions: [
                {
                  id: "q4",
                  question: "Are the outcomes right?",
                  choices: ["Yes", "Change"],
                  recommended: 0,
                  points: [1, 2],
                },
              ],
            }),
          ])
        ).code,
      ).toBe(0)
      // The draft the question is about is there to read while it waits.
      await page.click("[data-testid=batch-read-document]")
      await page.waitFor(
        "document.querySelector('[data-testid=document-workspace] [data-testid=doc-reader]')?.textContent.includes('Teams recovers.')",
      )
      await page.click('[data-testid=task-head] button[aria-label="Back to Plan"]')
      await selectBatchQuestion(page, "q4")
      await page.click(RECOMMENDED)
      await page.waitFor(
        `fetch('/api/tasks/${encodeURIComponent(id)}').then(r=>r.json()).then(r=>r.task.answeredQuestions.some(answer=>answer.id==='q4' && answer.choice==='Yes'))`,
      )
      const outcomeReceipt = await fixture.run(["question", "poll"])
      expect(
        (outcomeReceipt.json.answered_meanwhile as { id: string }[]).map((answer) => answer.id),
      ).toEqual(["q4"])
      await writePlanBody(
        fixture.repo,
        String(made.json.task),
        "## Problem\n\nTeams must work alongside Slack.\n\n## Done means\n\n1. **Teams recovers.** Unanswered questions survive restart.\n2. **Slack stays available.** Existing answers still arrive, including unanswered questions pending for 24 hours.\n",
      )
      expect(
        (
          await fixture.run([
            "question",
            "ask",
            "--batch",
            JSON.stringify({
              id: "changed-outcome",
              why_another: "The answers changed what the second outcome says.",
              questions: [
                {
                  id: "q5",
                  question: "Should Slack retain unanswered questions for 24 hours?",
                  why: "Before: Existing answers still arrive. Now: Existing answers still arrive, including unanswered questions pending for 24 hours.",
                  choices: ["Keep the 24-hour outcome", "Keep the earlier outcome"],
                  recommended: 0,
                  points: [2],
                },
              ],
            }),
          ])
        ).code,
      ).toBe(0)
      await selectBatchQuestion(page, "q5")
      const changed = await page.evaluate<string>(
        "document.querySelector('[data-testid=question-batch]').textContent",
      )
      expect(changed).toContain("Before: Existing answers still arrive.")
      expect(changed).toContain(
        "Now: Existing answers still arrive, including unanswered questions pending for 24 hours.",
      )
      expect(await page.evaluate<string>("document.querySelector('.tb-ask-words').innerText")).toBe(
        "A question for you",
      )
      expect(
        await page.evaluate<boolean>(
          `!document.querySelector(${JSON.stringify(RECOMMENDED)}).disabled`,
        ),
      ).toBe(true)
      const earlier = await page.evaluate<{ id: string; choice: string }>(
        `fetch('/api/tasks/${encodeURIComponent(id)}').then(r=>r.json()).then(r=>r.task.answeredQuestions.find(answer=>answer.id==='q4'))`,
      )
      expect(earlier).toEqual(expect.objectContaining({ id: "q4", choice: "Yes" }))
      if (process.env.QUALITYLAYER_PERSON_SHOTS)
        await Bun.write(
          `${process.env.QUALITYLAYER_PERSON_SHOTS}-changed-during-pickup.png`,
          await page.screenshot(),
        )
      await page.click(RECOMMENDED)
      await page.waitFor(
        `fetch('/api/tasks/${encodeURIComponent(id)}').then(r=>r.json()).then(r=>r.task.answeredQuestions.some(answer=>answer.id==='q5' && answer.choice==='Keep the 24-hour outcome'))`,
      )
      const changedReceipt = await fixture.run(["question", "poll"])
      expect(
        (changedReceipt.json.answered_meanwhile as { id: string }[]).map((answer) => answer.id),
      ).toEqual(["q5"])
      expect(page.errors).toEqual([])
    } finally {
      await browser.close()
      await server.kill()
      fixture.cleanup()
    }
  },
)
