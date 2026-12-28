// The real build as the App lists it: every step closed, and an opened step in words with its tasks.
// Files, tests first and done-when lines stay in the agents' record.
import { expect, test } from "bun:test"
import type { TaskDetail } from "../../src/server/api.ts"
import { findChrome, launchChrome, type Page } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { TASK_CARDS } from "../helpers/taskDocs.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("a step of the build opens to its words and tasks with pointer and keyboard, in both themes", async () => {
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome is required for the build list proof")
  const repo = await tmpRepo()
  await runAgent(repo, "inspect individual task details", { build: true, stopAt: "implement" })
  const server = await startCockpit(repo)
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  try {
    const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
    const id = tasks[0]?.id
    if (!id) throw new Error("missing real fixture task")
    const detail = (await server.json(`/api/tasks/${encodeURIComponent(id)}`)).task as TaskDetail
    const slice = detail.timeline?.slices[0]
    const first = slice?.tasks[0]
    if (!slice || !first) throw new Error("saved slice metadata is missing")
    const row = '[data-testid="slice"]'
    const head = `${row} button.ib-head`
    const expanded = `document.querySelector(${JSON.stringify(head)})?.getAttribute("aria-expanded")`
    for (const width of [1440, 1100])
      for (const theme of ["light", "dark"]) {
        await server.json("/api/config", { method: "PUT", body: JSON.stringify({ theme }) })
        const page = await browser.open(
          `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/checkpoint`,
        )
        await page.viewport(width, 900)
        await page.waitFor(
          `document.documentElement.dataset.theme === ${JSON.stringify(theme)} && ${expanded} === "true"`,
        )
        // The step the build is at stands open.
        const text = await page.evaluate<string>(
          `document.querySelector(${JSON.stringify(row)}).textContent`,
        )
        expect(text).toContain(slice.title)
        expect(text).toContain(first.title)
        // The trusted click focuses the row; Enter toggles its real disclosure back.
        await page.click(head)
        await page.waitFor(`${expanded} === "false"`)
        await page.press("Enter")
        await page.waitFor(`${expanded} === "true"`)
        expect(
          await page.evaluate<boolean>("document.documentElement.scrollWidth <= innerWidth + 1"),
        ).toBe(true)
        expect(page.errors).toEqual([])
      }
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})

function largerBuildCards() {
  const extra = Array.from({ length: 5 }, (_, index) => {
    const n = index + 3
    const tasks = [2 * index + 4, 2 * index + 5]
    const file = `src/slice-${n}.ts`
    return {
      slice: [
        `### Slice ${n}: Prepare part ${n} of the fixture`,
        "",
        "The fixture keeps each change in its own module.",
        "",
        "```diff",
        `+${file}  + fixture module`,
        "```",
        "",
        ...tasks.map((id) => `- [ ] T${id} Add fixture behavior ${id}`),
        "",
        "**Validation:** automated: `bun test`",
      ].join("\n"),
      details: tasks.map((id) =>
        [
          `#### T${id}`,
          `- **Objective:** Add fixture behavior ${id}.`,
          `- **Files:** \`${file}\`, \`tests/fixture-${id}.test.ts\``,
          "- **Test first:** The fixture behavior returns its expected value.",
          "- **Done when:**",
          "  - The fixture behavior has a passing focused check.",
          `  - verify: \`bun test tests/fixture-${id}.test.ts\``,
        ].join("\n"),
      ),
    }
  })
  return TASK_CARDS.replace(
    "#### T1",
    `${extra.map(({ slice }) => slice).join("\n\n")}\n\n#### T1`,
  ).replace(
    "## Proof order",
    `${extra.flatMap(({ details }) => details).join("\n\n")}\n\n## Proof order`,
  )
}

test("every step of the build is listed, at most the one in work open, on Plan → Implement and on return from Verify", async () => {
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome is required for Implement navigation proof")
  const repo = await tmpRepo()
  const server = await startCockpit(repo)
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  const selector = (step: string) => `nav button[data-step="${step}"]`
  const selected = (step: string) =>
    `document.querySelector(${JSON.stringify(`${selector(step)}[aria-current="step"]`)})`
  const steps = '[data-testid="board"] button.ib-head'
  const allListed = `(() => {
    const buttons = [...document.querySelectorAll(${JSON.stringify(steps)})];
    const open = buttons.filter(button => button.getAttribute('aria-expanded') === 'true');
    return buttons.length === 7 && open.length <= 1 && buttons.every(button => button.getBoundingClientRect().height > 0);
  })()`
  let page: Page | null = null
  let firstEntry = false
  let returned = false
  const labels: string[] = []
  try {
    const trace = await runAgent(repo, "verify populated Implement slices", {
      build: true,
      stopAt: "verify",
      cards: largerBuildCards(),
      async onLabel(label) {
        labels.push(label)
        if (label === "cards" && page === null) {
          const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
          const id = tasks[0]?.id
          if (!id) throw new Error("missing real fixture task")
          page = await browser.open(
            `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/checkpoint`,
          )
          await page.click(selector("plan"))
          await page.waitFor(selected("plan"))
          await page.click(selector("implement"))
          await page.waitFor(
            `${selected("implement")} && document.querySelector('[data-testid="stage-list-empty"]') && !document.querySelector('[data-testid="board"]')`,
          )
        }
        if (label === "implement" && page !== null && !firstEntry) {
          await page.click(selector("implement"))
          await page.waitFor(`${selected("implement")} && ${allListed}`)
          const last = `[data-slice="7"] button.ib-head`
          await page.click(last)
          await page.waitFor(
            `document.querySelector(${JSON.stringify(last)})?.getAttribute("aria-expanded") === "true"`,
          )
          firstEntry = true
        }
        if ((label === "quality" || label === "verify") && page !== null && !returned) {
          // The header still folds as Verify's page arrives, so the steps are pressed in the page
          // rather than where they stood a moment ago.
          const press = (step: string) =>
            page?.evaluate(`document.querySelector(${JSON.stringify(selector(step))}).click()`)
          await press("verify")
          await page.waitFor(
            `${selected("verify")} && document.querySelector('[data-testid="step-page"][data-step="verify"]')`,
          )
          await press("implement")
          await page.waitFor(`${selected("implement")} && ${allListed}`)
          expect(page.errors).toEqual([])
          returned = true
        }
      },
    })
    expect(trace.final.json.ok).toBe(true)
    if (!firstEntry || !returned)
      throw new Error(
        `The build did not reach Verify, after ${labels.join(", ")}: ${JSON.stringify(trace.final.json).slice(0, 1200)}`,
      )
  } finally {
    await browser.close()
    await server.kill()
    repo.cleanup()
  }
})
