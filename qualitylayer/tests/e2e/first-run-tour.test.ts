// A new user's first minutes in a real browser against the real App server: Home before the first
// task has no tour over it, leads with the next move (the New task card open and empty once an agent and a
// project are known, else Start your first task, Sign in or Set up an agent), and offers Show me around,
// which opens the Short tour (fetched as /tour.js only then), then explicitly selects Full and walks
// every connected stop. Esc brings the person back to Home with Continue the tour at that stop,
// their own preferences untouched; Done returns to Home and plays the ending once. Found missing on
// 2026-10-12, when the tour that was designed had never been built and no test said so.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { TOUR_STOPS, tourStops } from "../../src/ui/tour/stops.ts"
import { findChrome, launchChrome, type Page, skipAppTour } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

setDefaultTimeout(180_000)

const cleanups: (() => void | Promise<void>)[] = []
afterAll(async () => {
  for (const action of cleanups.splice(0).reverse()) await action()
})

beforeAll(async () => {
  await ensureBuilt()
})

const REQUEST = "document.querySelector('[data-testid=new-task-field]')?.value ?? ''"
const TIP = "document.querySelector('[data-testid=tour] [role=dialog]')?.textContent ?? ''"
const FIRST = "[data-testid=first-start]"
const ALL_OPTIONS = "[data-testid=quick-task] button[aria-label='All options']"
/** Home's next move before the first task: the open card, Start, Sign in to an agent, or Set up an agent. */
const LEAD =
  "[data-testid=quick-task],[data-testid=first-start],[data-testid=first-sign-in],[data-testid=first-set-up]"
const HOME = "document.querySelector('[data-testid=first-run],[data-testid=fresh-home]')"
/** The quiet action on Home: Show me around, or Continue the tour once one was paused. */
const TOURING =
  "[...document.querySelectorAll(':is([data-testid=first-run],[data-testid=fresh-home]) .q-btn.quiet')].find(b=>/around|Continue the tour/.test(b.textContent||''))"
/** Words from QualityLayer's own work that must never reach a new user's tour. */
const INTERNAL = /beta[. -]?\d|unstuck|Faster, cheaper agent runs|pilot shell|\bMax\b/i

/** In a browser the App first offers to open the desktop App; staying in the page is the other button. */
async function stayInPage(page: Page) {
  await page.waitFor(
    `${HOME}||[...document.querySelectorAll('button')].some(b=>b.textContent==='Open QualityLayer')`,
  )
  await page.evaluate(
    "[...document.querySelectorAll('button')].find(b=>b.textContent==='Open QualityLayer')?.click();true",
  )
  await page.waitFor(HOME)
}

test("a new user starts from the first-task page and walks the tour, then lands back on Home", async () => {
  expect(INTERNAL.test("Faster, cheaper agent runs")).toBe(true)
  expect(INTERNAL.test("Where the agent runs")).toBe(false)
  expect(INTERNAL.test("Max Ritter")).toBe(true)
  const repo = await tmpRepo()
  cleanups.push(() => repo.cleanup())
  // Claude Code and Codex are installed on this machine: their settings folders are there.
  mkdirSync(repo.env.CLAUDE_CONFIG_DIR ?? join(repo.home, ".claude"), { recursive: true })
  mkdirSync(repo.env.CODEX_HOME ?? join(repo.home, ".codex"), { recursive: true })
  const server = await startCockpit(repo)
  cleanups.push(() => server.kill())
  const executable = findChrome()
  expect(executable).not.toBeNull()
  const browser = await launchChrome(
    executable as string,
    { window: { width: 1440, height: 900 } },
    { keepTour: true },
  )
  cleanups.push(() => browser.close())

  const page = await browser.open(`${server.base}/?token=${server.token}`)
  await stayInPage(page)
  // The tour never starts by itself, and its script loads only when the person asks for it.
  await new Promise((resolve) => setTimeout(resolve, 1500))
  expect(await page.evaluate<boolean>("!document.querySelector('[data-testid=tour]')")).toBe(true)
  expect(page.requests.some((url) => url.endsWith("/tour.js"))).toBe(false)
  await skipAppTour(page)
  expect(
    await page.evaluate<boolean>("!document.querySelector('[data-testid=first-command]')"),
  ).toBe(true)
  // The main action follows the agents: Start once one is signed in, else Sign in or Set up an agent.
  await page.waitFor("!document.body.textContent.includes('Checking your agents')")
  await page.waitFor(`document.querySelector(${JSON.stringify(LEAD)})`)
  const lead = await page.evaluate<string>(
    `document.querySelector(${JSON.stringify(LEAD)})?.dataset.testid ?? ''`,
  )
  expect(["quick-task", "first-start", "first-sign-in", "first-set-up"]).toContain(lead)
  const full = lead === "quick-task" ? ALL_OPTIONS : lead === "first-start" ? FIRST : null
  if (full !== null) {
    await page.click(full)
    await page.waitFor("document.querySelector('[data-testid=new-task]')")
    // New task opens empty: the example request is only its placeholder.
    expect(await page.evaluate<string>(REQUEST)).toBe("")
    // The shared launch owns both destinations; opening it starts no agent or workflow.
    expect(
      await page.evaluate<boolean>(
        "document.querySelector('[data-testid=new-task]')?.textContent.includes('In my own agent') === true",
      ),
    ).toBe(true)
    await page.evaluate(
      "(() => {const field=document.querySelector('[data-testid=new-task-field]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'the invoice PDF cuts off long customer names');field.dispatchEvent(new Event('input',{bubbles:true}));return true})()",
    )
    await page.waitFor(`(${REQUEST}) === "the invoice PDF cuts off long customer names"`)
    await page.click("[data-testid=new-task] [data-slot=dialog-close]")
  }
  await page.evaluate(
    "localStorage.setItem('qualitylayer-tour-preference-proof','kept');localStorage.setItem('qualitylayer-artifact-favorites-v1',JSON.stringify([JSON.stringify(['lasting','web','app-model'])]));true",
  )

  // Show me around: the tour opens on the example task, with its own script.
  await page.evaluate(`${TOURING}?.click();true`)
  await page.waitFor("document.querySelector('[data-testid=tour] [role=dialog]')")
  expect(page.requests.some((url) => url.endsWith("/tour.js"))).toBe(true)
  const length = "document.querySelector('[data-testid=tour-length] [role=radiogroup]')"
  const chooseLength = async (label: "Short" | "Full", total: number) => {
    await page.waitFor(
      "document.querySelector('[data-testid=tour]')?.getAttribute('aria-busy') === 'false'",
    )
    await page.evaluate(
      `[...${length}.querySelectorAll('[role=radio]')].find(b=>b.textContent?.trim()===${JSON.stringify(label)})?.click();true`,
    )
    await page.waitFor(
      `document.querySelector('.q-tour-count')?.textContent === ${JSON.stringify(`1 of ${total}`)}`,
    )
    expect(
      await page.evaluate<string>(
        `${length}.querySelector('[aria-checked=true]')?.textContent?.trim() ?? ''`,
      ),
    ).toBe(label)
  }
  await page.waitFor("document.querySelector('.q-tour-tip h2')?.textContent === 'Needs you'")
  expect(
    await page.evaluate<string>(
      `${length}.querySelector('[aria-checked=true]')?.textContent?.trim() ?? ''`,
    ),
  ).toBe("Short")
  expect(
    await page.evaluate<string>("document.querySelector('.q-tour-count')?.textContent ?? ''"),
  ).toBe(`1 of ${tourStops("short").length}`)
  await chooseLength("Full", TOUR_STOPS.length)
  await chooseLength("Short", tourStops("short").length)
  await chooseLength("Full", TOUR_STOPS.length)
  const seen: string[] = []
  for (let n = 1; n <= TOUR_STOPS.length; n++) {
    const stop = TOUR_STOPS[n - 1]
    await page.waitFor(
      `document.querySelector('.q-tour-tip h2')?.textContent === ${JSON.stringify(stop?.label)}`,
    )
    await page.waitFor(
      "document.querySelector('[data-testid=tour]')?.getAttribute('aria-busy') === 'false'",
    )
    await page.waitFor(
      `document.querySelector('.q-tour-count')?.textContent === ${JSON.stringify(`${n} of ${TOUR_STOPS.length}`)}`,
    )
    seen.push(
      (await page.evaluate<string>(
        "document.querySelector('.q-tour-tip h2')?.textContent ?? ''",
      )) ?? "",
    )
    // The ring settles round the unit the stop names, inside the window: the whole unit, or the
    // part of it that is in view when it is taller than the page. A part can still be moving into
    // place as its stop opens (on CI's Linux the files panel did), and the ring follows within a
    // quarter second: that is what a person sees, so it is waited for.
    const ringed = `(() => {
      const ring = document.querySelector('.q-tour-ring')?.getBoundingClientRect()
      const part = document.querySelector(${JSON.stringify(stop?.sel)})?.getBoundingClientRect()
      if (!ring || !part || ring.width <= 0 || ring.height < 40) return false
      const w = Math.min(ring.right, part.right) - Math.max(ring.left, part.left)
      const h = Math.min(ring.bottom, part.bottom) - Math.max(ring.top, part.top)
      return w > 0 && h > 0 && ring.left >= 0 && ring.top >= 0 && ring.right <= innerWidth && ring.bottom <= innerHeight && ring.left <= Math.max(6, part.left) + 1
    })()`
    const inside = await page.waitFor(ringed, 4000).then(
      () => true,
      () => false,
    )
    const rects = await page.evaluate<string>(
      `JSON.stringify([document.querySelector('.q-tour-ring')?.getBoundingClientRect(), document.querySelector(${JSON.stringify(stop?.sel)})?.getBoundingClientRect()])`,
    )
    expect(inside, `${stop?.label} is ringed: ${rects}`).toBe(true)
    // The example is the website's public one: nothing of QualityLayer's own release work (the
    // source demo's "Faster, cheaper agent runs" showed here in beta.54, 2026-10-12).
    const text = await page.evaluate<string>("document.body.innerText")
    const publicText =
      stop?.place === "settings" ? text.replaceAll("Claude Max", "Claude plan") : text
    expect(`${stop?.label}: ${publicText.match(INTERNAL)?.[0] ?? "clean"}`).toBe(
      `${stop?.label}: clean`,
    )
    if (stop?.place === "home" || stop?.place === "plan")
      expect(text).toContain("Usage-based billing")
    const shots = process.env.QUALITYLAYER_TOUR_SHOTS
    if (shots) await Bun.write(join(shots, `stop-${n}.png`), await page.screenshot())
    if (stop?.place === "plan") {
      await page.evaluate(
        "(() => { const button=[...document.querySelectorAll('[data-testid=plan-review-actions] button')].find(b=>b.textContent?.trim()==='Approve Plan'); if(!button)throw new Error('Approve Plan missing'); button.click(); return true })()",
      )
    } else if (stop?.place === "build") {
      await page.evaluate(
        "[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent?.trim()==='Approve & start')?.click();true",
      )
    } else if (n < TOUR_STOPS.length) await page.click(".q-tour-tip .q-btn.primary")
  }
  expect(seen).toEqual(TOUR_STOPS.map((s) => s.label))
  expect(await page.evaluate<string>(TIP)).toContain("Done")

  // Esc ends it: back to Home before the first task, where the person left it, offering Continue the tour.
  await page.press("Escape")
  await stayInPage(page)
  await page.waitFor(
    `(${TOURING})?.textContent === ${JSON.stringify(`Continue the tour · ${TOUR_STOPS.length} of ${TOUR_STOPS.length}`)}`,
  )
  if (full !== null) {
    // The request the person wrote before the tour is kept for New task.
    await page.click(full)
    await page.waitFor(`(${REQUEST}) === "the invoice PDF cuts off long customer names"`)
    await page.click("[data-testid=new-task] [data-slot=dialog-close]")
  }
  expect(
    await page.evaluate<string>("localStorage.getItem('qualitylayer-tour-preference-proof') ?? ''"),
  ).toBe("kept")
  expect(
    await page.evaluate<string>("localStorage.getItem('qualitylayer-artifact-favorites-v1') ?? ''"),
  ).toBe(JSON.stringify([JSON.stringify(["lasting", "web", "app-model"])]))
  expect(await page.evaluate<string>("window.location.search")).toBe("")
  expect(
    await page.evaluate<string>("localStorage.getItem('qualitylayer-route') ?? ''"),
  ).not.toContain("seven-demo")

  // Continue opens the tour at the stop it was left on; Done fades it, returns to Home and plays the ending once.
  await page.evaluate(`${TOURING}?.click();true`)
  await page.waitFor(
    `document.querySelector('.q-tour-tip h2')?.textContent === ${JSON.stringify(TOUR_STOPS.at(-1)?.label)}`,
  )
  await page.waitFor(
    "document.querySelector('[data-testid=tour]')?.getAttribute('aria-busy') === 'false'",
  )
  await page.click(".q-tour-tip .q-btn.primary")
  await stayInPage(page)
  await page.waitFor("document.querySelector('.q-fx')", 5000)
  await page.waitFor("!document.querySelector('.q-fx')", 6000)
  await page.waitFor(`(${TOURING})?.textContent === 'Show me around'`)
  // The native tour's illustrative approval reads stay in its page, even though the real route exists.
  expect(
    page.requests.filter((url) =>
      /^\/api\/tasks\/[^/]+\/outside-approval$/.test(new URL(url).pathname),
    ),
  ).toEqual([])
  expect(page.errors).toEqual([])
})
