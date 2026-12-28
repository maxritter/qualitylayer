import { expect, test } from "bun:test"
import { join } from "node:path"
import { openReader, waitForQuestion } from "../helpers/app-by-selector.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { writePlanBody } from "../helpers/scriptedAgent.ts"
import { showFact } from "../helpers/task-menu.ts"
import { TASK_PLAN } from "../helpers/taskDocs.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("an explicit Plan question survives a fresh browser with its unchanged Done means point", async () => {
  const chrome = findChrome()
  if (chrome === null) {
    expect(process.env.QUALITYLAYER_REQUIRE_RENDER).not.toBe("1")
    return
  }
  await ensureBuilt()
  const repo = await tmpRepo()
  const made = await repo.run(["task", "start", "Teams alongside Slack"])
  const slug = String(made.json.task)
  await writePlanBody(
    repo.repo,
    slug,
    TASK_PLAN.replace(
      "### 1. The binary prints its version.\n\n`app --version` prints the semantic version from package.json and exits 0.",
      "### 1. Teams recovers.\n\nUnanswered questions survive restart.",
    ),
  )
  const question = "Should unanswered questions survive restart?"
  expect(
    (
      await repo.run([
        "question",
        "show",
        JSON.stringify({
          id: "restart-choice",
          question,
          choices: ["Preserve unanswered questions", "Ask again after restart"],
          recommended: 0,
          about: {
            doc: "01-plan.md",
            section: "Done means",
            quote: "Unanswered questions survive restart.",
          },
        }),
      ])
    ).json.ok,
  ).toBe(true)
  const server = await startCockpit(repo)
  let browser = await launchChrome(chrome)
  try {
    const listed = (await server.json("/api/tasks")).tasks as { id: string; slug: string }[]
    const id = listed.find((t) => t.slug === slug)?.id
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id ?? "")}/01-plan.md`,
    )
    // A question asked in the terminal is a preview until the person answers here.
    await waitForQuestion(page)
    await page.waitFor(
      "document.querySelector('[data-testid=focus-card]')?.textContent.includes('Should unanswered questions survive restart?')",
    )
    await page.click("[data-testid=focus-choice][data-index='0']")
    let saved = false
    for (let i = 0; i < 100 && !saved; i++) {
      const data = (await server.json(`/api/tasks/${encodeURIComponent(id ?? "")}`)).task as {
        answeredQuestions: { id?: string; question: string; choice: string }[]
      }
      saved = data.answeredQuestions.some(
        (answer) =>
          answer.id === "restart-choice" &&
          answer.question === question &&
          answer.choice === "Preserve unanswered questions",
      )
      if (!saved) await Bun.sleep(50)
    }
    expect(saved).toBe(true)
    await browser.close()
    browser = await launchChrome(chrome)
    const fresh = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id ?? "")}/01-plan.md`,
    )
    await fresh.waitFor("document.querySelector('[data-testid=task-view]')")
    await openReader(fresh, "01-plan.md")
    const detail = (await server.json(`/api/tasks/${encodeURIComponent(id ?? "")}`)).task as {
      answeredQuestions: {
        id?: string
        question: string
        choice: string
        via?: string
        about?: unknown
      }[]
    }
    expect(detail.answeredQuestions).toContainEqual(
      expect.objectContaining({
        id: "restart-choice",
        question,
        choice: "Preserve unanswered questions",
        via: "app",
        about: {
          doc: "01-plan.md",
          section: "Done means",
          quote: "Unanswered questions survive restart.",
        },
      }),
    )
    expect(await Bun.file(join(repo.repo, "docs/plans", slug, "01-plan.md")).text()).toContain(
      "### 1. Teams recovers.\n\nUnanswered questions survive restart.",
    )
    // The answer stands on the Plan's page while the agent writes on.
    await showFact(fresh, "decided-with-you")
    const decided = await fresh.evaluate<string>(
      "document.querySelector('[data-testid=decided-with-you]').textContent",
    )
    expect(decided).toContain(question)
    expect(decided).toContain("Preserve unanswered questions")
    const delivered = await repo.run(["question", "poll", "--task", slug])
    expect(delivered.json.ok).toBe(true)
    expect(delivered.json.answered_meanwhile).toContainEqual(
      expect.objectContaining({
        status: "answered",
        id: "restart-choice",
        question,
        choice: "Preserve unanswered questions",
      }),
    )
    expect(delivered.json.item_answers).toEqual([])
    expect([...page.errors, ...fresh.errors]).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})
