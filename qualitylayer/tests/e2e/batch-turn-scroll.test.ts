// A question batch whose open question has tall diagrams: the whole turn is reachable by scrolling,
// on a desktop and a phone window in light and dark. One current batch owns the answers while the
// step's document is one row away (Read opens it). A real task asks it through
// `question ask --batch`; headless Chrome opens the real Cockpit and measures what a person can
// reach. The check never relies on `scrollIntoView` alone: it asks which ancestor clips the control
// and whether that ancestor is one a person can scroll (`overflow: auto`), then clicks with real input.

import { expect, test } from "bun:test"
import { waitForQuestion } from "../helpers/app-by-selector.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { writePlanBody } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

const TALL =
  "flowchart TB\n  A[Agent asks] --> B[Wait command]\n  B --> C[Stop hook]\n  C --> D[Answer lands]\n  D --> E[Agent reads it]\n  E --> F[Plan is written]\n  F --> G[You review]\n  G --> H[Build starts]"

const choices = [
  {
    label: "Yes, answer inside Slack",
    facts: ["Works where the team already talks", "Needs one Slack app per company"],
    diagram: TALL,
    evidence: [{ label: "Slack docs" }],
  },
  {
    label: "No, answer in the App only",
    facts: ["Least new code", "Teammates must open the App"],
    diagram: TALL,
  },
]

/** What a person can do with `selector`: whether a scrollable ancestor reaches it, and where it ends up. */
const reach = (selector: string) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return { found: false };
  const clippers = [];
  for (let p = el.parentElement; p; p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (p.scrollHeight > p.clientHeight + 1 && cs.overflowY !== 'visible')
      clippers.push({ tag: p.className.toString().slice(0, 40), overflow: cs.overflowY });
  }
  const scrollers = [];
  for (let p = el.parentElement; p; p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (/(auto|scroll)/.test(cs.overflowY) && p.scrollHeight > p.clientHeight + 1) scrollers.push(p);
  }
  const doc = document.scrollingElement;
  if (doc && doc.scrollHeight > doc.clientHeight + 1) scrollers.push(doc);
  const hidden = clippers.filter((c) => c.overflow === 'hidden' || c.overflow === 'clip');
  const box = el.getBoundingClientRect();
  return { found: true, hidden, scrollers: scrollers.length, inView: box.top >= 0 && box.bottom <= innerHeight };
})()`

/** Bring the target into its scrollable ancestors; retained content below it is not the target. */
const toEnd = (selector: string) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const by = hit ? hit.tagName + (hit.dataset.testid ? '[' + hit.dataset.testid + ']' : '') + '.' + String(hit.className).slice(0, 80) + ' in ' + (hit.closest('[data-testid]')?.dataset.testid ?? '-') : 'nothing';
  return { top: r.top, bottom: r.bottom, inner: innerHeight, covered: !(hit === el || el.contains(hit)), by };
})()`

test("a long batch turn scrolls to its last control with one current question owner", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  repo.env.CODEX_THREAD_ID = "batch-scroll"
  const start = await repo.run(["task", "start", "long batch turn", "--app"])
  const slug = String(start.json.task)
  await writePlanBody(repo.repo, slug)
  const questions = [1, 2, 3].map((n) => ({
    id: `scroll-q${n}`,
    question: `Can people answer an ask from inside Slack? (${n})`,
    grade: 3,
    why: "Teammates live in Slack; the App is one more place to open.",
    choices,
    recommended: 0,
    points: [n],
  }))
  expect(
    (
      await repo.run([
        "question",
        "ask",
        "--batch",
        JSON.stringify({ id: "scroll-batch", questions }),
      ])
    ).json.ok,
  ).toBe(true)
  const server = await startCockpit(repo)
  const chrome = findChrome()
  const row = ((await server.json("/api/tasks")).tasks as { id: string }[])[0]
  if (!row || !chrome) throw new Error("The scroll fixture needs its task and Chrome.")
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  try {
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(row.id)}/01-plan.md`,
    )
    // The batch was asked by an agent in a terminal (CODEX_THREAD_ID): the App previews it until
    // the person chooses Answer here instead, which turns it into the App's own question batch.
    await waitForQuestion(page)
    await page.waitFor("document.querySelector('[data-testid=question-batch]')")
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      await page.viewport(width, height)
      // A new window size may show the terminal preview again; the choice is made once more then.
      await waitForQuestion(page)
      for (const theme of ["light", "dark"]) {
        await page.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)};true`)
        await page.evaluate(
          "document.querySelector('[data-testid=question-batch]').focus({preventScroll:true})",
        )
        await page.press("PageDown")
        // The recommended choice is open; open the other too, so both tall diagrams are on the page.
        await page.evaluate(
          "document.querySelectorAll('[data-testid=batch-choice-head][aria-expanded=false]').forEach(button => button.click());true",
        )
        await page.waitFor(
          "document.querySelectorAll('[data-testid=question-batch] .mermaid-body svg').length >= 2",
          15000,
        )
        const label = `${width}x${height} ${theme}`
        // The retained inline brief must not create another live owner of the same question.
        expect(
          await page.evaluate<number>(
            "[...document.querySelectorAll('[data-testid=question-batch]')].filter(node=>node.getBoundingClientRect().width>0).length",
          ),
          `${label}: one visible batch`,
        ).toBe(1)
        expect(
          await page.evaluate<number>(
            "document.querySelectorAll('[data-testid=batch-question][data-question-id=scroll-q1]').length",
          ),
          `${label}: one active question`,
        ).toBe(1)
        for (const selector of [
          "[data-testid=question-batch] button[type=submit]",
          "[data-testid=batch-read-document]",
        ]) {
          await page.waitFor(
            `(async () => {
              const sample = () => ${reach(selector)};
              const first = sample();
              if (!first.found || first.hidden.length || first.scrollers < 1) return false;
              await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              return JSON.stringify(first) === JSON.stringify(sample());
            })()`,
            5000,
          )
          const seen = await page.evaluate<{
            found: boolean
            hidden?: unknown[]
            scrollers?: number
          }>(reach(selector))
          expect(seen.found, `${label}: ${selector} exists`).toBe(true)
          expect(seen.hidden, `${label}: ${selector} is not behind overflow:hidden`).toEqual([])
          expect(
            seen.scrollers,
            `${label}: a scrollable ancestor reaches ${selector}`,
          ).toBeGreaterThan(0)
          const measureEnd = () =>
            page.evaluate<{
              top: number
              bottom: number
              inner: number
              covered: boolean
              by: string
            }>(toEnd(selector))
          let end = await measureEnd()
          // A new viewport animates the shell's columns, and a slow machine is still mid-transition
          // here; measure again until the layout rests (at most ~5 s). Asserted below as before.
          for (
            let attempt = 0;
            attempt < 50 && (end.covered || end.top < 0 || end.bottom > end.inner + 1);
            attempt++
          ) {
            await Bun.sleep(100)
            end = await measureEnd()
          }
          expect(end.top, `${label}: ${selector} is on screen at the end`).toBeGreaterThanOrEqual(0)
          expect(end.bottom).toBeLessThanOrEqual(end.inner + 1)
          expect(end.covered, `${label}: nothing covers ${selector} (hit: ${end.by})`).toBe(false)
        }
        // The card itself fills the content width; nothing runs sideways.
        expect(
          await page.evaluate<boolean>("document.documentElement.scrollWidth <= innerWidth"),
          `${label}: no sideways scroll`,
        ).toBe(true)
      }
    }
    // The strip reaches another question, and the document is one row away: while the batch waits the
    // step's page is that row, and Read opens the Reader.
    await page.viewport(390, 844)
    await waitForQuestion(page)
    await page.evaluate(
      "document.querySelectorAll('[data-testid=batch-strip-item]')[1].scrollIntoView({block:'center',behavior:'instant'})",
    )
    await page.click("[data-testid=batch-strip-item]:nth-of-type(2)")
    await page.waitFor(
      "document.querySelector('[data-testid=batch-strip-place]')?.textContent.includes('question 2 of 3')",
    )
    expect(
      await page.evaluate<boolean>(
        "getComputedStyle(document.querySelector('.ir-stage-reader')).display === 'none'",
      ),
      "the document does not trail under the waiting card",
    ).toBe(true)
    await page.evaluate(toEnd("[data-testid=batch-read-document]"))
    await page.click("[data-testid=batch-read-document]")
    await page.waitFor(
      "document.querySelector('.ir-stage-reader') !== null && getComputedStyle(document.querySelector('.ir-stage-reader')).display !== 'none'",
    )
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
}, 180000)

test("a single tall question above the document scrolls to its last control", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  repo.env.CODEX_THREAD_ID = "single-scroll"
  const start = await repo.run(["task", "start", "long single turn", "--app"])
  await writePlanBody(repo.repo, String(start.json.task))
  expect(
    (
      await repo.run([
        "question",
        "show",
        JSON.stringify({
          question: "Can people answer an ask from inside Slack?",
          grade: 3,
          why: "Teammates live in Slack; the App is one more place to open.",
          choices,
          recommended: 0,
        }),
      ])
    ).json.ok,
  ).toBe(true)
  const server = await startCockpit(repo)
  const chrome = findChrome()
  const row = ((await server.json("/api/tasks")).tasks as { id: string }[])[0]
  if (!row || !chrome) throw new Error("The scroll fixture needs its task and Chrome.")
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  try {
    const page = await browser.open(
      `${server.base}/?token=${server.token}#/task/${encodeURIComponent(row.id)}/01-plan.md`,
    )
    // Asked from a terminal session (CODEX_THREAD_ID): previewed until Answer here instead.
    await waitForQuestion(page)
    await page.waitFor("document.querySelector('[data-testid=focus-card]')")
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      await page.viewport(width, height)
      await waitForQuestion(page)
      await page.waitFor(
        "document.querySelectorAll('[data-testid=focus-card] svg').length >= 2",
        15000,
      )
      const label = `${width}x${height}`
      for (const selector of ["[data-testid=focus-send]", "[data-testid=focus-more]"]) {
        await page.waitFor(
          `(async () => {
            const sample = () => ${reach(selector)};
            const first = sample();
            if (!first.found || first.hidden.length || (first.scrollers < 1 && !first.inView)) return false;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return JSON.stringify(first) === JSON.stringify(sample());
          })()`,
          5000,
        )
        const seen = await page.evaluate<{
          hidden?: unknown[]
          scrollers?: number
          inView?: boolean
        }>(reach(selector))
        expect(seen.hidden, `${label}: ${selector} is not behind overflow:hidden`).toEqual([])
        // A card that fits the window needs no scroll; a taller one is reached by a scrollable ancestor.
        expect(
          (seen.scrollers ?? 0) > 0 || seen.inView === true,
          `${label}: ${selector} is on screen or a scrollable ancestor reaches it`,
        ).toBe(true)
        const measureEnd = () =>
          page.evaluate<{
            top: number
            bottom: number
            inner: number
            covered: boolean
          }>(toEnd(selector))
        let end = await measureEnd()
        // A diagram or a font that settles late moves the layout once; measure again until it
        // rests (at most ~5 s). The end state is asserted below exactly as before.
        for (
          let attempt = 0;
          attempt < 50 && (end.covered || end.top < 0 || end.bottom > end.inner + 1);
          attempt++
        ) {
          await Bun.sleep(100)
          end = await measureEnd()
        }
        expect(end.top, `${label}: ${selector} is on screen at the end`).toBeGreaterThanOrEqual(0)
        expect(end.bottom).toBeLessThanOrEqual(end.inner + 1)
        expect(
          end.covered,
          `${label}: nothing covers ${selector} (hit: ${(end as { by?: string }).by})`,
        ).toBe(false)
      }
    }
    expect(page.errors).toEqual([])
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
}, 180000)
