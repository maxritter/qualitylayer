// Real unresolved questions remain reachable at every supported width. Reading the
// complete Plan preserves the selected question and its unsent words.

import { expect, test } from "bun:test"
import { join } from "node:path"
import { openReader, waitForQuestion } from "../helpers/app-by-selector.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

const chrome = findChrome()
const skip = chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1"

for (const width of [1280, 390, 320])
  test.skipIf(skip)(
    `at ${width}px every unresolved question stays reachable through document reading`,
    async () => {
      await ensureBuilt()
      const repo = await tmpRepo()
      const made = await repo.run(["task", "start", "verify independent question navigation"])
      expect(made.json.ok).toBe(true)
      const dir = await seedPlanWithArtifact(repo, String(made.json.task))
      const file = join(dir, "01-plan.md")
      await Bun.write(file, (await Bun.file(file).text()).replace(/^stage: .*$/m, "stage: plan"))
      expect(
        (
          await repo.run([
            "question",
            "ask",
            "--batch",
            JSON.stringify({
              id: "navigation",
              questions: [1, 2, 3].map((number) => ({
                id: `navigation-${number}`,
                question: `Which storage scope should decision ${number} use?`,
                choices: ["Only this task", "Every task in the project"],
                recommended: 0,
                points: [],
              })),
            }),
          ])
        ).json.ok,
      ).toBe(true)
      const cockpit = await startCockpit(repo)
      const id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id ?? ""
      const browser = await launchChrome(chrome as string, { window: { width, height: 900 } })
      try {
        const page = await browser.open(
          `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(id)}/01-plan.md`,
        )
        await waitForQuestion(page)
        await page.waitFor(
          "document.querySelector('[data-testid=batch-question]')?.dataset.questionId==='navigation-1'",
        )
        await page.evaluate(
          "document.querySelector('[data-testid=question-batch]').focus({preventScroll:true})",
        )
        for (const number of [1, 2, 3]) {
          await page.waitFor(
            `document.querySelector('[data-testid=batch-question]')?.dataset.questionId==='navigation-${number}'`,
          )
          expect(
            await page.evaluate<boolean>(`(() => {
          const card=document.querySelector('[data-testid=question-batch]').getBoundingClientRect();
          const buttons=[...document.querySelectorAll('[data-testid=batch-choice], [data-testid=batch-question]')];
          return card.width>0 && buttons.every(button=>{const r=button.getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth}) && document.documentElement.scrollWidth<=innerWidth;
        })()`),
          ).toBe(true)
          if (number < 3) await page.press("ArrowDown")
        }
        await page.type(
          "textarea[placeholder='Or write your own answer…']",
          "Keep this navigation draft",
        )
        await openReader(page, "01-plan.md")
        expect(
          await page.evaluate<string>(
            "document.querySelector('[data-testid=doc-reader], [data-testid=step-page]').textContent",
          ),
        ).toContain("Done means")
        await page.evaluate(
          "(() => {const heading=[...document.querySelectorAll('[data-testid=document-workspace] h2')].find(heading=>heading.textContent.trim()==='Done means');heading.scrollIntoView({block:'center',behavior:'instant'})})()",
        )
        await page.waitFor(
          "(() => {const heading=[...document.querySelectorAll('[data-testid=document-workspace] h2')].find(heading=>heading.textContent.trim()==='Done means');const r=heading.getBoundingClientRect();return r.width>0&&r.top>=0&&r.bottom<=innerHeight})()",
        )
        await page.evaluate(
          "(() => {const button=[...document.querySelectorAll('[data-testid=task-steps] nav .tb-step')].find(button=>button.textContent.trim()==='Plan');button.setAttribute('data-return-question','true');button.scrollIntoView({block:'nearest',behavior:'instant'})})()",
        )
        await page.click("[data-return-question]")
        await page.evaluate(
          "document.querySelector('[data-testid=question-batch] textarea').scrollIntoView({block:'center',behavior:'instant'})",
        )
        await page.click("[data-testid=question-batch] textarea")
        await page.waitFor(
          "document.querySelector('[data-testid=batch-question]')?.dataset.questionId==='navigation-3' && [...document.querySelectorAll('[data-testid=question-batch]')].filter(node=>node.getBoundingClientRect().width>0).length===1",
        )
        expect(
          await page.evaluate<string>(
            "document.querySelector('[data-testid=question-batch] textarea').value",
          ),
        ).toBe("Keep this navigation draft")
        const turn = (await cockpit.json(`/api/tasks/${encodeURIComponent(id)}/interaction`))
          .interaction as { turn: { questions: { id: string }[]; answered: unknown[] } }
        expect(turn.turn.questions.map((question) => question.id)).toEqual([
          "navigation-1",
          "navigation-2",
          "navigation-3",
        ])
        expect(turn.turn.answered).toEqual([])
        if (process.env.QUALITYLAYER_SHOT)
          await Bun.write(
            `${process.env.QUALITYLAYER_SHOT}-questions-${width}.png`,
            await page.screenshot(),
          )
        expect(page.errors).toEqual([])
      } finally {
        await browser.close()
        await cockpit.kill()
        repo.cleanup()
      }
    },
  )
