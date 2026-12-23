// Tell me more on the real card: a batch is asked through the built binary, headless Chrome presses
// M and picks "I don't get the question", the status panel appears at once, the request reaches the
// waiting agent (`wait` hands it over, and the panel shows it picked up), the agent answers with
// `question more` and a reworded question, and the card shows the new wording, Updated and the
// Earlier wording. A multi-select question sends its picks as one answer.

import { afterEach, beforeAll, expect, test } from "bun:test"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { answerHereInstead } from "../release/person-actions.ts"

beforeAll(ensureBuilt)
let repo: TmpRepo | undefined
let app: Cockpit | undefined
let browser: Awaited<ReturnType<typeof launchChrome>> | undefined
afterEach(async () => {
  await browser?.close()
  browser = undefined
  await app?.kill()
  app = undefined
  repo?.cleanup()
  repo = undefined
})

const member = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  question: `Where should ${id} come from?`,
  choices: [{ label: "Config" }, { label: "Code" }, { label: "Both" }],
  recommended: 0,
  points: [],
  ...extra,
})

test("Tell me more: panel at once, the agent picks it up and republishes, the card shows the new wording and the old", async () => {
  repo = await tmpRepo()
  repo.env.QUALITYLAYER_SESSION = "more-card"
  await repo.run(["task", "start", "more context", "--app"])
  const batch = {
    id: "b1",
    title: "Sources",
    questions: [member("q1"), member("q2", { multi: true })],
  }
  const asked = await repo.run(["question", "ask", "--batch", JSON.stringify(batch)])
  expect(asked.json.ok, JSON.stringify(asked.json)).toBe(true)
  app = await startCockpit(repo)
  const row = ((await app.json("/api/tasks")).tasks as { id: string }[])[0]
  const chrome = findChrome()
  if (!row || !chrome) throw new Error("The fixture needs its task and Chrome.")
  browser = await launchChrome(chrome, { window: { width: 1360, height: 1100 }, env: repo.env })
  const page = await browser.open(
    `${app.base}/?token=${app.token}#/task/${encodeURIComponent(row.id)}/01-plan.md`,
  )
  await answerHereInstead(page)
  await page.waitFor("document.querySelector('[data-testid=question-batch]')")
  await page.press("M")
  await page.waitFor(
    "document.activeElement?.textContent === \"I don't get the question\" && !!document.querySelector('[data-testid=more-pick]')",
  )
  await page.click("[data-testid=more-pick] .more-btns button")
  // The panel is the first thing in the question, and the old grey line is gone.
  await page.waitFor(
    "document.querySelector('[data-testid=batch-question]')?.firstElementChild?.getAttribute('data-testid') === 'batch-more-status'",
  )
  expect(
    await page.evaluate<string>(
      "document.querySelector('[data-testid=batch-more-status]').textContent",
    ),
  ).toContain("is rewriting this question in plainer words.")
  // The polling agent is handed the request.
  const woke = await repo.run(["question", "poll", "--batch", "b1"])
  expect(JSON.stringify(woke.json)).toContain("I don't understand this question")
  await page.waitFor(
    "document.querySelector('[data-testid=batch-more-status] li.done:nth-child(2)')",
  )
  // The agent answers with a reworded question.
  const patch = `${repo.repo}/more.json`
  await Bun.write(
    patch,
    JSON.stringify({
      question: "Where do the Slack permissions come from?",
      choices: ["A settings file", "Built into the program", "Both"],
      found: { text: "Permissions are what the bot may do in Slack.", evidence: [] },
    }),
  )
  const more = await repo.run(["question", "more", "q1", "--file", patch])
  expect(more.json, JSON.stringify(more.json)).toMatchObject({ ok: true, id: "q1" })
  await page.waitFor(
    "document.querySelector('[data-testid=batch-question] h3')?.textContent === 'Where do the Slack permissions come from?'",
  )
  expect(
    await page.evaluate<string>(
      "document.querySelector('[data-testid=batch-more-status]').textContent",
    ),
  ).toContain("rewritten in plainer words")
  expect(await page.evaluate<boolean>("document.activeElement?.tagName === 'H3'")).toBe(true)
  expect(
    await page.evaluate<string>(
      "document.querySelector('[data-testid=earlier-wording]').textContent",
    ),
  ).toContain("Where should q1 come from?")
  expect(await page.evaluate<string>("document.querySelector('.qbc-found').textContent")).toContain(
    "Permissions are what the bot may do",
  )

  // The multi-select member: toggles, one Send for the picks.
  await page.click("[data-testid=batch-strip] [data-testid=batch-strip-item]:nth-child(2)")
  await page.waitFor(
    "document.querySelectorAll('[data-testid=batch-question] input[type=checkbox]').length === 3",
  )
  await page.click("[data-testid=batch-choices] > div:nth-child(1) [data-testid=batch-choice]")
  await page.click("[data-testid=batch-choices] > div:nth-child(3) [data-testid=batch-choice]")
  await page.waitFor(
    "document.querySelector('[data-testid=batch-multi-send]').textContent === 'Send 2 choices'",
  )
  await page.click("[data-testid=batch-multi-send]")
  await page.waitFor(
    "[...document.querySelectorAll('[data-testid=batch-strip-item]')].some((item) => item.dataset.state === 'answered' && item.title.includes('Config + Both'))",
  )
})

test("Cancel on a member's Tell me more: the panel goes, the card is plain waiting, the other members are untouched", async () => {
  repo = await tmpRepo()
  repo.env.QUALITYLAYER_SESSION = "more-cancel"
  await repo.run(["task", "start", "cancel more context", "--app"])
  const batch = {
    id: "b1",
    title: "Sources",
    questions: [member("q1"), member("q2"), member("q3")],
  }
  const asked = await repo.run(["question", "ask", "--batch", JSON.stringify(batch)])
  expect(asked.json.ok, JSON.stringify(asked.json)).toBe(true)
  app = await startCockpit(repo)
  const row = ((await app.json("/api/tasks")).tasks as { id: string }[])[0]
  const chrome = findChrome()
  if (!row || !chrome) throw new Error("The fixture needs its task and Chrome.")
  browser = await launchChrome(chrome, { window: { width: 1360, height: 1100 }, env: repo.env })
  const page = await browser.open(
    `${app.base}/?token=${app.token}#/task/${encodeURIComponent(row.id)}/01-plan.md`,
  )
  await answerHereInstead(page)
  await page.waitFor("document.querySelector('[data-testid=question-batch]')")
  // q1 has a request; the card shows its panel.
  await page.press("M")
  await page.waitFor("!!document.querySelector('[data-testid=more-pick]')")
  await page.click("[data-testid=more-pick] .more-btns button")
  await page.waitFor("!!document.querySelector('[data-testid=batch-more-status]')")
  // The agent takes the request, so Cancel is a real cancel of a picked-up request.
  const woke = await repo.run(["question", "poll", "--batch", "b1"])
  expect(JSON.stringify(woke.json)).toContain("I don't understand this question")
  await page.waitFor(
    "document.querySelector('[data-testid=batch-more-status] li.done:nth-child(2)')",
  )
  await page.click("[data-testid=batch-more-status] .q-link")
  // The panel goes and the card is plain waiting again, with its choices.
  await page.waitFor("!document.querySelector('[data-testid=batch-more-status]')")
  expect(
    await page.evaluate<number>(
      "document.querySelectorAll('[data-testid=batch-question] [data-testid=batch-choice]').length",
    ),
  ).toBe(3)
  // The request is cancelled on the server, for that member only, and no question file appears.
  const snapshot = (await app.json(
    `/api/tasks/${encodeURIComponent(row.id)}/interaction/turn/snapshot`,
  )) as {
    turn: { questions: { id: string; more?: { cancelled?: number } }[] }
  }
  expect(snapshot.turn.questions.map((q) => [q.id, typeof q.more?.cancelled === "number"])).toEqual(
    [
      ["q1", true],
      ["q2", false],
      ["q3", false],
    ],
  )
  // The agent answering the cancelled request is told so; a wait hears nothing about it.
  const patch = `${repo.repo}/late.json`
  await Bun.write(patch, JSON.stringify({ found: { text: "Too late.", evidence: [] } }))
  const late = await repo.run(["question", "more", "q1", "--file", patch])
  expect(JSON.stringify(late.json)).toContain("cancelled")
  const quiet = await repo.run(["wait", "--batch", "b1", "--seconds", "2"])
  expect(JSON.stringify(quiet.json)).not.toContain("I don't understand this question")
  // The strip still shows all three members, none answered; the other members are plain.
  expect(
    await page.evaluate<string>(
      "[...document.querySelectorAll('[data-testid=batch-strip-item]')].map((i) => i.dataset.state).join(',')",
    ),
  ).not.toContain("answered")
  await page.click("[data-testid=batch-strip] [data-testid=batch-strip-item]:nth-child(2)")
  await page.waitFor(
    "document.querySelector('[data-testid=batch-question] h3')?.textContent === 'Where should q2 come from?'",
  )
  expect(
    await page.evaluate<boolean>("!document.querySelector('[data-testid=batch-more-status]')"),
  ).toBe(true)
})
