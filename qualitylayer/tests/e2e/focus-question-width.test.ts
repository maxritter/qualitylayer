// The question card fits at both 760 and 1280 px, as one column of choice rows (layout A) from the
// Interaction Rethink artifact. A real task asks a grade-3 Plan question through `question show` (after one
// answered question about a passage); a headless Chrome opens the real Cockpit at 760 and at
// 1280 px and measures the card, its choices and the page under it. Without
// Chrome the measuring is skipped, unless QUALITYLAYER_REQUIRE_RENDER=1 (as CI sets it).

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { writePlanBody } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { answerHereInstead, openReader } from "../release/person-actions.ts"

let repo: TmpRepo
let cockpit: Cockpit | null = null

beforeAll(async () => {
  await ensureBuilt()
})

afterEach(async () => {
  await cockpit?.kill()
  cockpit = null
  repo?.cleanup()
})

const QUOTE = "prints the semantic version from package.json and exits 0"

const asked = (question: string, grade: 1 | 3) =>
  JSON.stringify({
    question,
    grade,
    why: "Only the root command reads the flag; a subcommand would need its own.",
    choices: [
      {
        label: "On the root command only",
        detail: "The Plan is written from them as they stand.",
        facts: ["Reads: package.json at build time", "Exit code: 0, nothing else printed"],
        diagram: "flowchart LR\n  CLI[qualitylayer] --> V[--version]\n  V --> P[package.json]",
        evidence: [{ label: "01-plan.md · Done means", href: "01-plan.md#done-means" }],
      },
      {
        label: "On every subcommand",
        facts: ["Reads: package.json for each command", "Needs: a shared option parser"],
        diagram: "flowchart LR\n  CLI[qualitylayer] --> S[subcommands] --> V[--version]",
      },
      {
        label: "A version subcommand instead",
        facts: ["Breaks: the --version habit of other CLIs"],
        diagram: "flowchart LR\n  CLI[qualitylayer] --> C[version]",
      },
    ],
    recommended: 0,
    about: { doc: "01-plan.md", section: "Done means", quote: QUOTE },
    ahead: 4,
  })

type Seen = {
  viewport: number
  page: number
  card: [number, number]
  columns: number
  choiceWidths: number[]
  diagrams: number
  openRows: number
  rows: number
  showEverything: boolean
  outside: string[]
}

const MEASURE = `(() => {
  const card = document.querySelector('[data-testid=focus-card]')
  const box = card.getBoundingClientRect()
  const opts = [...card.querySelectorAll('[data-testid="focus-choice"]')]
  // Choices side by side share the first one's top; stacked ones each start lower.
  const first = Math.round(opts[0].getBoundingClientRect().top)
  const columns = opts.filter((o) => Math.round(o.getBoundingClientRect().top) === first).length
  const outside = []
  for (const el of card.querySelectorAll('*')) {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.right > box.right + 1 && !el.closest('.q-diagram'))
      outside.push(el.tagName + '.' + el.className + ' ' + Math.round(r.right - box.right))
  }
  return {
    viewport: window.innerWidth,
    page: document.documentElement.scrollWidth,
    card: [Math.round(box.left), Math.round(box.right)],
    columns,
    choiceWidths: opts.map(o => o.getBoundingClientRect().width),
    diagrams: card.querySelectorAll('[data-testid="focus-choice-diagram"]').length,
    openRows: card.querySelectorAll('.cl-row.open').length,
    rows: card.querySelectorAll('.cl-row').length,
    showEverything: [...document.querySelectorAll('button')].some((b) => b.textContent === 'Show everything'),
    outside,
  }
})()`

describe("the question card at the width of an App window beside the terminal, and wide", () => {
  test("at 760 and 1280 px readable choices fit inside the question card", async () => {
    const executable = findChrome()
    if (executable === null) {
      expect(process.env.QUALITYLAYER_REQUIRE_RENDER).not.toBe("1")
      return
    }
    repo = await tmpRepo()
    const started = await repo.run(["task", "start", "add a --version flag"])
    const slug = String(started.json.task)
    await writePlanBody(repo.repo, slug)
    cockpit = await startCockpit(repo)
    const id =
      ((await cockpit.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
        (t) => t.slug === slug,
      )?.id ?? ""
    // The earlier passage answer comes through the App's real authority, not forged native chat.
    expect(
      (
        await repo.run([
          "question",
          "ask",
          "--batch",
          JSON.stringify({
            id: "width-first-batch",
            small: "One earlier answer establishes the passage marker for this browser fixture.",
            questions: [
              {
                ...JSON.parse(asked("Where the flag lives", 1)),
                id: "width-first-question",
                points: [1],
              },
            ],
          }),
        ])
      ).json.ok,
    ).toBe(true)
    expect(
      (
        await cockpit.json(`/api/tasks/${encodeURIComponent(id)}/interaction/turn/answer`, {
          method: "POST",
          body: JSON.stringify({
            batch: "width-first-batch",
            id: "width-first-question",
            choice: 0,
          }),
        })
      ).ok,
    ).toBe(true)
    expect(
      (await repo.run(["question", "show", asked("Where the version flag is read", 3)])).json.ok,
    ).toBe(true)

    for (const width of [760, 1280]) {
      const browser = await launchChrome(executable, { window: { width, height: 1100 } })
      try {
        const page = await browser.open(
          `${cockpit.base}/?token=${cockpit.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
        )
        if (width <= 820) {
          await page.waitFor("document.querySelector('.ir-stage-tools button')")
          await page.click(".ir-stage-tools button:first-of-type")
        }
        await answerHereInstead(page)
        await page.waitFor(
          "document.querySelectorAll('[data-testid=focus-card] [data-testid=\"focus-choice-diagram\"] .mermaid-body > svg').length === 1",
        )
        await page.waitFor("document.querySelector('.ir-stage [data-testid=focus-card]')")
        const seen = await page.evaluate<Seen>(MEASURE)
        // A picture of what was measured, for the build's evidence: QUALITYLAYER_SHOT names the file.
        if (process.env.QUALITYLAYER_SHOT)
          await Bun.write(
            process.env.QUALITYLAYER_SHOT.replace(/(\.png)?$/, `-${width}.png`),
            await page.screenshot(),
          )
        expect(seen.viewport).toBe(width)
        // Only the recommended row is open (the rest fold), and the page does not scroll sideways.
        expect(seen.openRows).toBe(1)
        expect(seen.rows).toBeGreaterThan(1)
        expect(seen.showEverything).toBe(false)
        expect(seen.page).toBeLessThanOrEqual(width)
        expect(seen.card[1]).toBeLessThanOrEqual(width)
        expect(seen.outside).toEqual([])
        // Only the recommended row is open, so one picture; the choices are one column of equal rows.
        expect(seen.diagrams).toBe(1)
        expect(seen.columns).toBe(1)
        expect(seen.choiceWidths.every((w) => Math.abs(w - (seen.choiceWidths[0] ?? 0)) < 1)).toBe(
          true,
        )
        expect(seen.choiceWidths.every((width) => width >= 280)).toBe(true)
        // While the question waits the page is the card and one row for the document; the Reader holds
        // the file whole and opens from that row (or Files).
        await openReader(page, "01-plan.md")
        await page.waitFor(
          "!document.querySelector('[role=dialog]') && [...document.querySelectorAll('[data-testid=document-workspace] [data-testid=doc-reader], [data-testid=document-workspace] [data-testid=step-page]')].some(el=>el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0)",
        )
        // The Decided with you line keeps the answer; its saved record keeps its number.
        const decided = "[data-testid=document-workspace] [data-testid=decided-with-you]"
        await page.waitFor(`document.querySelector('${decided}')`)
        if (!(await page.evaluate<boolean>(`document.querySelector('${decided}').open`)))
          await page.click(`${decided} > summary`)
        const row =
          "[...document.querySelectorAll('[data-testid=document-workspace] [data-testid=decided-with-you] .stop-decided-row')].find(r=>r.textContent.includes('Where the flag lives'))"
        await page.waitFor(`${row}?.getBoundingClientRect().height>0`)
        expect(await page.evaluate<string>(`${row}.textContent`)).toContain(
          "On the root command only",
        )
        const detail = (await cockpit.json(`/api/tasks/${encodeURIComponent(id)}`)).task as {
          answeredQuestions: import("../../src/core/task/question.ts").AnsweredQuestion[]
        }
        expect(
          detail.answeredQuestions.find((q) => q.question === "Where the flag lives")?.number,
        ).toBe(1)
        expect(detail.answeredQuestions.find((q) => q.number === 1)?.about).toMatchObject({
          doc: "01-plan.md",
          section: "Done means",
          quote: QUOTE,
        })
        expect(
          await page.evaluate<boolean>("document.documentElement.scrollWidth <= innerWidth"),
        ).toBe(true)
        await page.evaluate(
          "(() => {const button=[...document.querySelectorAll('.ir-inline-steps .q-tab')].find(button=>button.textContent.trim()==='Plan');button.setAttribute('data-return-question','true');button.scrollIntoView({block:'nearest',behavior:'instant'})})()",
        )
        await page.click("[data-return-question]")
        await page.waitFor(
          "document.querySelector('[data-testid=focus-card]')?.getBoundingClientRect().width>0",
        )
      } finally {
        await browser.close()
      }
    }
  }, 180_000)
})
