import { expect, test } from "bun:test"
import { selectBatchQuestion } from "../helpers/app-by-selector.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { planWithDoneMeans, writePlanBody } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("More, literal own words and the recommended row work independently in a narrow batch", async () => {
  await ensureBuilt()
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome is required for release verification")
  const repo = await tmpRepo()
  let cockpit: Awaited<ReturnType<typeof startCockpit>> | null = null
  const browser = await launchChrome(chrome, { window: { width: 320, height: 900 } })
  try {
    repo.env.CODEX_THREAD_ID = "input-fixture"
    const start = await repo.run(["task", "start", "add a --version flag", "--app"])
    const slug = String(start.json.task)
    await writePlanBody(
      repo.repo,
      slug,
      planWithDoneMeans([
        "**The version works at the root.** The root command prints it.",
        "**Own words remain literal.** The text is kept as typed.",
        "**Unknown decisions keep their assumption.** Not sure leaves the recommendation.",
      ]),
    )
    const batch = {
      id: "input-batch",
      questions: [1, 2, 3].map((n) => ({
        id: `input-q${n}`,
        question: `Version decision ${n}?`,
        why: "Choose the behavior for local scripts.",
        choices: [{ label: "Use a file" }, { label: "Use memory" }],
        recommended: 0,
        points: [n],
      })),
    }
    expect((await repo.run(["question", "ask", "--batch", JSON.stringify(batch)])).json.ok).toBe(
      true,
    )
    cockpit = await startCockpit(repo)
    const id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id ?? ""
    const page = await browser.open(
      `${cockpit.base}/?token=${cockpit.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
    )
    const saved = (predicate: string) =>
      page.waitFor(
        `(async () => { const response = await fetch('/api/tasks/${encodeURIComponent(id)}/interaction'); const turn = (await response.json()).interaction.turn; return ${predicate}; })()`,
      )
    await selectBatchQuestion(page, "input-q1")
    await page.click(".qbc-help button:first-of-type")
    await page.waitFor("!!document.querySelector('[data-testid=more-pick] .more-field')")
    await page.type(
      "[data-testid=more-pick] .more-field",
      "Explain how the file survives a restart",
    )
    expect(
      await page.evaluate<number>(
        "document.querySelector('[data-testid=question-batch] .question-composer textarea').value.length",
      ),
    ).toBe(0)
    await page.click("[data-testid=more-pick] .more-own button")
    await saved(
      "turn.questions.find(q => q.id === 'input-q1')?.more?.request === 'Explain how the file survives a restart'",
    )
    expect((await repo.run(["question", "poll"])).json.more_requests).toMatchObject([
      { id: "input-q1", request: "Explain how the file survives a restart" },
    ])
    expect(
      (await cockpit.json(`/api/tasks/${encodeURIComponent(id)}/interaction`)).interaction,
    ).toMatchObject({
      turn: { questions: [{ id: "input-q1" }, { id: "input-q2" }, { id: "input-q3" }] },
    })
    expect(
      (
        await repo.run([
          "question",
          "ask",
          "--batch",
          JSON.stringify({
            ...batch,
            questions: batch.questions.map((q) =>
              q.id === "input-q1"
                ? {
                    ...q,
                    grade: 2,
                    found: {
                      text: "A committed file survives process and server restart.",
                      evidence: [],
                    },
                  }
                : q,
            ),
          }),
        ])
      ).json.ok,
    ).toBe(true)
    await page.waitFor(
      "document.querySelector('.qbc-found')?.innerText.includes('survives process')",
    )
    if (process.env.QUALITYLAYER_SHOT)
      await Bun.write(`${process.env.QUALITYLAYER_SHOT}-more-320.png`, await page.screenshot())
    await selectBatchQuestion(page, "input-q2")
    await page.click("[data-testid=question-batch] .question-composer textarea")
    await page.type("[data-testid=question-batch] .question-composer textarea", "001")
    await selectBatchQuestion(page, "input-q3")
    await selectBatchQuestion(page, "input-q2")
    expect(
      await page.evaluate<string>(
        "document.querySelector('[data-testid=question-batch] .question-composer textarea').value",
      ),
    ).toBe("001")
    await page.click("[data-testid=question-batch] .question-composer button[type=submit]")
    await saved("turn.answered.some(q => q.id === 'input-q2' && q.choice === '001')")
    expect((await repo.run(["question", "poll"])).json.answered_meanwhile).toMatchObject([
      { id: "input-q2", choice: "001", words: "001" },
    ])
    await selectBatchQuestion(page, "input-q3")
    await page.viewport(390, 900)
    // The recommended row is the one click that takes the recommendation.
    await page.click("[data-testid=batch-choice][data-recommended=true]")
    await saved(
      "turn.answered.some(q => q.id === 'input-q3' && q.choice === 'Use a file' && q.kind !== 'unsure')",
    )
    expect((await repo.run(["question", "poll"])).json.answered_meanwhile).toMatchObject([
      { id: "input-q3", choice: "Use a file" },
    ])
    await selectBatchQuestion(page, "input-q1")
    expect(await page.evaluate<boolean>("document.documentElement.scrollWidth <= innerWidth")).toBe(
      true,
    )
    if (process.env.QUALITYLAYER_SHOT)
      await Bun.write(`${process.env.QUALITYLAYER_SHOT}-remaining-390.png`, await page.screenshot())
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await cockpit?.kill()
    repo.cleanup()
  }
})
