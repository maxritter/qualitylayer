import { expect, test } from "bun:test"
import { join } from "node:path"
import { openReader } from "../helpers/app-by-selector.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { present } from "../helpers/present"
import { tmpRepo } from "../helpers/tmpRepo.ts"

// Headless Chrome on CI's Linux runners mistimes this browser case (it passes on macOS); it stays on
// for local runs and is tracked as a known CI issue.
const linuxCi = process.env.CI === "true" && process.platform === "linux"

type Rect = {
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
}
type HandbackLayout = {
  card: Rect & { clientWidth: number }
  text: Rect & { clientWidth: number; scrollWidth: number }
  prompt: Rect & { clientWidth: number; scrollWidth: number }
  actions: Rect
  buttons: Rect[]
  row: Rect
}

// The card is one column with no frame: its title, ready prompt and two buttons stay inside it and do not
// overlap, and the folded Plan document is one row under it.
function handbackReadable({ card, text, prompt, actions, buttons, row }: HandbackLayout): boolean {
  const inside = (rect: Rect) =>
    rect.width > 0 &&
    rect.height > 0 &&
    rect.left >= card.left &&
    rect.right <= card.right &&
    rect.top >= card.top &&
    rect.bottom <= card.bottom
  const above = (upper: Rect, lower: Rect) => upper.bottom <= lower.top
  return (
    card.width > 0 &&
    card.clientWidth > 0 &&
    inside(text) &&
    text.width >= Math.min(320, card.clientWidth) &&
    text.scrollWidth <= text.clientWidth &&
    inside(prompt) &&
    prompt.scrollWidth <= prompt.clientWidth &&
    above(text, prompt) &&
    inside(actions) &&
    above(prompt, actions) &&
    buttons.length === 2 &&
    buttons.every(inside) &&
    buttons.every((button) => button.top >= actions.top && button.bottom <= actions.bottom) &&
    row.width > 0 &&
    above(card, row)
  )
}

const handbackLayout = `(() => {
  const card = document.querySelector('[data-testid=handed-back]')
  const text = card?.querySelector('h2')
  const prompt = card?.querySelector('[data-testid=handback-prompt]')
  const actions = card?.querySelector('.qbc-help')
  const row = document.querySelector('[data-testid=batch-doc]')
  if (!card || !text || !prompt || !actions || !row) return null
  const rect = el => el.getBoundingClientRect().toJSON()
  const sized = el => ({...rect(el), clientWidth: el.clientWidth, scrollWidth: el.scrollWidth})
  return {
    card: {...rect(card), clientWidth: card.clientWidth},
    text: sized(text),
    prompt: sized(prompt),
    actions: rect(actions),
    buttons: [...actions.querySelectorAll('button')].map(rect),
    row: rect(row)
  }
})()`

test("handback readability accepts the one-column card and rejects narrow, clipped or overlapping content", () => {
  const box = (left: number, top: number, width: number, height: number): Rect => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  })
  const wide = (rect: Rect, clientWidth = rect.width, scrollWidth = rect.width) => ({
    ...rect,
    clientWidth,
    scrollWidth,
  })
  const desktop: HandbackLayout = {
    card: { ...box(0, 0, 728, 300), clientWidth: 728 },
    text: wide(box(0, 40, 728, 24)),
    prompt: wide(box(0, 130, 560, 70)),
    actions: box(0, 220, 255, 28),
    buttons: [box(0, 220, 140, 28), box(152, 220, 103, 28)],
    row: box(0, 340, 728, 32),
  }
  expect(handbackReadable(desktop)).toBe(true)
  const compact: HandbackLayout = {
    card: { ...box(0, 0, 366, 330), clientWidth: 366 },
    text: wide(box(0, 40, 366, 44)),
    prompt: wide(box(0, 150, 366, 90)),
    actions: box(0, 260, 255, 28),
    buttons: [box(0, 260, 140, 28), box(152, 260, 103, 28)],
    row: box(0, 370, 366, 60),
  }
  expect(handbackReadable(compact)).toBe(true)
  expect(handbackReadable({ ...desktop, text: wide(box(0, 40, 319, 24)) })).toBe(false)
  expect(handbackReadable({ ...desktop, text: wide(box(0, 40, 728, 24), 728, 740) })).toBe(false)
  expect(handbackReadable({ ...desktop, prompt: wide(box(0, 130, 560, 70), 560, 600) })).toBe(false)
  expect(handbackReadable({ ...desktop, prompt: wide(box(0, 50, 560, 70)) })).toBe(false)
  expect(handbackReadable({ ...desktop, actions: box(0, 120, 255, 28) })).toBe(false)
  expect(
    handbackReadable({ ...desktop, buttons: [box(700, 220, 100, 28), box(0, 220, 80, 28)] }),
  ).toBe(false)
  expect(handbackReadable({ ...desktop, buttons: [box(0, 220, 140, 28)] })).toBe(false)
  expect(handbackReadable({ ...desktop, row: box(0, 200, 728, 32) })).toBe(false)
})

test.skipIf(linuxCi)(
  "a closed Plan task keeps its prompt controls and existing document reader",
  async () => {
    const repo = await tmpRepo()
    repo.env.CODEX_THREAD_ID = "handback-visual-fixture"
    const words = "rename the heading Links to Opening links in README.md"
    const prompt =
      "In README.md, rename the heading Links to Opening links. Check the rendered heading."
    let server: Awaited<ReturnType<typeof startCockpit>> | undefined
    let browser: Awaited<ReturnType<typeof launchChrome>> | undefined
    try {
      expect((await repo.run(["task", "start", words])).json).toMatchObject({
        phase: "plan",
        created: true,
      })
      const before = await repo.git(["status", "--porcelain"])
      expect(
        (
          await repo.run([
            "task",
            "handback",
            "One heading in one file",
            "--title",
            "Rename a doc heading",
            "--prompt",
            prompt,
          ])
        ).json.ok,
      ).toBe(true)
      expect(await repo.git(["status", "--porcelain"])).toBe(before)
      server = await startCockpit(repo)
      const tasks = (await server.json("/api/tasks")).tasks as { id: string }[]
      expect(tasks).toHaveLength(1)
      const id = present(tasks[0], "tasks[0]").id
      browser = await launchChrome(present(findChrome(), "a Chrome install"), {
        window: { width: 1280, height: 1000 },
        env: repo.env,
      })
      const page = await browser.open(
        `${server.base}/?token=${server.token}#/task/${encodeURIComponent(id)}/01-plan.md`,
      )
      await page.waitFor(
        "document.querySelector('[data-testid=handback-prompt]') && document.querySelector('[data-testid=handed-back]')",
      )
      expect(
        await page.evaluate<number>(
          "document.querySelectorAll('[data-testid=handed-back]').length",
        ),
      ).toBe(1)
      expect(
        await page.evaluate<string>(
          "document.querySelector('[data-testid=handed-back]').getAttribute('aria-label')",
        ),
      ).toBe("Handed back")
      // A quiet record: no frame, no floating legend, and the Plan document is one row under the card.
      expect(
        await page.evaluate<boolean>(
          "(() => { const card = document.querySelector('[data-testid=handed-back]'); const row = document.querySelector('[data-testid=batch-doc]'); return getComputedStyle(card).borderTopWidth === '0px' && !document.querySelector('.ir-turn-legend, .ir-turn-card') && row?.textContent.includes('01-plan.md') && row.textContent.includes('Handed back') && row.textContent.includes('Read the Plan') && [...document.querySelectorAll('[data-testid=doc-reader],[data-testid=step-page]')].every(el => el.getBoundingClientRect().height === 0) })()",
        ),
      ).toBe(true)
      await page.evaluate(
        "Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(text)=>{window.__handbackCopied=text}}})",
      )
      expect(
        await page.evaluate<string>(
          "document.querySelector('[data-testid=handback-prompt]').textContent",
        ),
      ).toContain(prompt)
      await openReader(page, "01-plan.md")
      expect(
        await page.evaluate<number>(
          "document.querySelectorAll('[data-testid=document-workspace]').length",
        ),
      ).toBe(1)
      expect(
        await page.evaluate<boolean>(
          "document.querySelector('[data-testid=interaction-topbar] [data-testid=doc-file-chip]')===null && [...document.querySelectorAll('[data-testid=doc-reader],[data-testid=step-page]')].some(el=>el.getBoundingClientRect().width>0)",
        ),
      ).toBe(true)
      await page.waitFor(
        "[...document.querySelectorAll('[data-testid=doc-reader],[data-testid=step-page]')].some(el=>el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0 && el.textContent.includes('rename the heading Links'))",
      )
      expect(
        await page.evaluate<number>(
          "document.querySelectorAll('textarea[aria-label=\"Give feedback on document\"]').length",
        ),
      ).toBe(0)
      await page.evaluate(
        "[...document.querySelectorAll('[data-testid=task-steps] nav button')].find(el=>el.getBoundingClientRect().width>0&&el.textContent.trim()==='Plan').setAttribute('data-handback-return','true')",
      )
      await page.click('[data-handback-return="true"]')
      await page.waitFor(
        "document.querySelector('[data-testid=handed-back] .qbc-help button')?.getBoundingClientRect().width>0",
      )
      await page.click("[data-testid=handed-back] .qbc-help button:first-child")
      expect(await page.evaluate<string>("window.__handbackCopied")).toBe(prompt)
      await page.click("[data-testid=handed-back] .qbc-help button:last-child")
      expect(await page.evaluate<string>("window.__handbackCopied")).toBe(
        `Using QualityLayer, plan a feature: ${words}`,
      )
      if (
        await page.evaluate<boolean>(
          "Boolean(document.querySelector('[data-testid=sidebar-button][aria-label=\"Hide the agent and files\"]'))",
        )
      )
        await page.click('[data-testid="sidebar-button"]')
      await page.viewport(390, 1000)
      await page.click("button[aria-label='More']")
      expect(
        await page.evaluate<boolean>(
          "[...document.querySelectorAll('[role=menuitem]')].some(x=>x.textContent==='Open the task folder')",
        ),
      ).toBe(false)
      await page.press("Escape")
      for (const width of [1280, 390])
        for (const theme of ["light", "dark"]) {
          await page.viewport(width, 1000)
          await page.evaluate(
            `document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.classList.toggle('dark',${theme === "dark"})`,
          )
          // The page re-lays out for a moment after a resize; the card is judged where it has settled.
          try {
            await page.waitFor(
              `(() => { const layout = ${handbackLayout}; return !!layout && (${handbackReadable.toString()})(layout) })()`,
              10_000,
            )
          } catch (cause) {
            const layout = await page.evaluate(`(() => ({
              width: innerWidth,
              theme: document.documentElement.dataset.theme,
              now: !!document.querySelector('[data-testid=handed-back]')?.closest('.ir-stage-decision'),
              readable: ${handbackLayout},
            }))()`)
            throw new Error(`Handback prompt layout: ${JSON.stringify(layout)}`, { cause })
          }
          await page.waitFor(
            "document.documentElement.scrollWidth===document.documentElement.clientWidth",
            10_000,
          )
          if (process.env.QUALITYLAYER_DOCS_SHOTS) {
            // Colours ease over 150 ms after a theme change; a picture waits for them to settle.
            await Bun.sleep(600)
            await Bun.write(
              join(process.env.QUALITYLAYER_DOCS_SHOTS, `handback-${width}-${theme}.png`),
              await page.screenshot(),
            )
          }
        }
      expect(page.errors).toEqual([])
    } finally {
      await browser?.close()
      await server?.kill()
      repo.cleanup()
    }
  },
)
