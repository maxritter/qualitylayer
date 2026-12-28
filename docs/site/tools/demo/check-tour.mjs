import { join } from "node:path"
import { squeezedFrames } from "../frame-width.mjs"
import { CHAPTERS } from "./story.mjs"

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

// The tour as a visitor plays it: the built page with `?guide`, its own player (src/app-demo-guide) and
// only its Start and Next buttons. The player has its own locator, clicks and page changes, so a beat that
// runs on Playwright can still fail here. Every beat that fails or has to be tried again counts, also one
// the short tour plays unseen between two steps.

/** Longer than a beat's own waits plus one new start of its chapter. */
const STEP_LIMIT = 90_000

/** Each length and motion setting once, in the two themes. */
export const TOURS = [
  { mode: "short", motion: "no-preference", theme: "dark" },
  { mode: "short", motion: "reduce", theme: "light" },
  { mode: "full", motion: "no-preference", theme: "light" },
  { mode: "full", motion: "reduce", theme: "dark" },
]

export const beatsOf = (mode) =>
  CHAPTERS.flatMap((chapter) => chapter.beats.flatMap((beat, index) => (mode === "full" || beat.short ? [{ chapter, index }] : [])))

/** What the guide's panel says, or null while a page change replaces it. */
const readPanel = (page) =>
  page
    .evaluate(() => {
      const root = document.querySelector(".gd")
      if (!root) return null
      const trouble = root.querySelector(".gd-problem")
      return {
        busy: root.hasAttribute("data-busy"),
        count: root.querySelector(".gd-count")?.textContent ?? "",
        trouble: trouble && !trouble.hidden ? trouble.textContent : "",
      }
    })
    .catch(() => null)

async function waitForStep(page, count) {
  const until = Date.now() + STEP_LIMIT
  while (Date.now() < until) {
    const panel = await readPanel(page)
    if (panel && !panel.busy && panel.count === count) return panel
    await sleep(120)
  }
  return null
}

/** The page of a visitor: nothing prepared but the theme, and no request leaves the demo. */
async function openTour(browser, { base, width, height, tour }) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: tour.theme, reducedMotion: tour.motion })
  const page = await context.newPage()
  const refused = []
  const log = []
  page.on("pageerror", (error) => log.push(`page error ${error.message.split("\n")[0]}`))
  page.on("console", (message) => {
    const text = message.text()
    if (text.startsWith("[guide]")) log.push(text.split("\n")[0].slice("[guide] ".length))
  })
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url())
    if (["data:", "blob:"].includes(url.protocol) || (url.origin === base && !url.pathname.startsWith("/api/"))) return route.continue()
    refused.push(url.origin + url.pathname)
    return route.abort()
  })
  await page.goto(`${base}/app-demo/?story&guide`, { waitUntil: "load" })
  return { context, page, refused, log }
}

/** What a chapter's page shows that must never reach the stage; one line per problem. */
export async function pageProblems(page, chapter, refused) {
  const problems = []
  // Settings' About shows the product's author credit on purpose; any other "Max" is a leak.
  const words = (await page.locator("body").innerText()).replace(/Built by Max Ritter|About Max\b/g, "")
  const internal = /beta[. -]?\d|(?<!Claude )\bMax\b|Ritter|undefined|NaN/.exec(words)
  if (internal) {
    problems.push(`${chapter.id}: internal text "${words.slice(Math.max(0, internal.index - 40), internal.index + 60)}"`)
  }
  for (const wrong of await squeezedFrames(page)) problems.push(`${chapter.id}: ${wrong}`)
  if (refused.length) problems.push(`${chapter.id}: requests outside the demo ${[...new Set(refused)].join(", ")}`)
  return problems
}

/** The steps a tour plays: all of its beats, or those of the chapters asked for, by their place in it. */
const stepsOf = ({ mode }, only) => beatsOf(mode).map((step, at) => ({ ...step, at })).filter(({ chapter }) => !only || only.includes(chapter.id))

/** Next, or the chapter list where the asked chapters leave a gap. */
const goTo = (page, step, before) =>
  step.at === (before?.at ?? -1) + 1
    ? page.locator(".gd-primary").click()
    : page.locator(".gd-jump").selectOption(String(CHAPTERS.indexOf(step.chapter)))

/** Plays one step and takes its picture. Returns what went wrong; throws when the step never ends. */
async function playStep({ page, log, refused }, step, before, { total, picture }) {
  await goTo(page, step, before)
  const panel = await waitForStep(page, `${step.at + 1} of ${total}`)
  await sleep(250)
  await page.screenshot({ path: picture })
  const said = log.splice(0)
  if (!panel) throw new Error([`did not finish in ${STEP_LIMIT / 1000} s`, ...said].join("; "))
  if (panel.trouble) said.push(`the visitor reads "${panel.trouble}"`)
  return [...said, ...(await pageProblems(page, step.chapter, refused.splice(0)))]
}

/** A visitor who leaves and comes back finds the page their step belongs to, not a fresh App under its text. */
async function checkReturn(page, count) {
  const place = () => new URL(page.url()).hash
  const left = place()
  const guide = page.url().replace(/\?.*$/, "?story&guide")
  await page.goto("about:blank")
  await page.goto(guide, { waitUntil: "load" })
  if (!(await waitForStep(page, count))) throw new Error("the step does not play again after a return")
  if (place() !== left) throw new Error(`the guide comes back over ${place() || "the start page"} instead of ${left}`)
}

/** One whole tour. Returns how many problems it had; each is printed with the step where it showed. */
async function playTour(browser, tour, opts) {
  const name = `${tour.mode}-${tour.motion === "reduce" ? "reduced" : "motion"}-${tour.theme}`
  const total = beatsOf(tour.mode).length
  const visit = await openTour(browser, { ...opts, tour })
  let where = "start"
  let problems = 0
  let before
  const report = (text) => {
    problems++
    console.log(`FAIL ${name} ${where}: ${text}`)
  }
  try {
    if (!(await waitForStep(visit.page, `${beatsOf("short").length} steps`))) throw new Error("the guide did not open")
    if (tour.mode === "full") await visit.page.locator(".gd-mode", { hasText: "Full" }).click()
    const steps = stepsOf(tour, opts.only)
    for (const step of steps) {
      where = `step ${step.at + 1} (${step.chapter.id} beat ${step.index + 1})`
      const picture = join(opts.out, `tour-${name}-${String(step.at + 1).padStart(2, "0")}-${step.chapter.id}-${step.index + 1}.png`)
      for (const problem of await playStep(visit, step, before, { total, picture })) report(problem)
      before = step
    }
    where = "coming back"
    await checkReturn(visit.page, `${before.at + 1} of ${total}`)
    console.log(`${problems ? "FAIL" : "ok  "} tour ${name}: ${steps.length} of ${total} steps played, ${problems} problem(s)`)
  } catch (error) {
    report(error instanceof Error ? error.message.split("\n")[0] : String(error))
  } finally {
    await visit.context.close()
  }
  return problems
}

/** Every tour, two at a time: more would slow each other's page loads past the beats' own waits. */
export async function runBrowserTours(browser, opts) {
  const waiting = [...TOURS]
  const worker = async () => {
    let problems = 0
    for (let tour = waiting.shift(); tour; tour = waiting.shift()) problems += await playTour(browser, tour, opts)
    return problems
  }
  const [one, other] = await Promise.all([worker(), worker()])
  return one + other
}

/** What Tailwind's reset leaves of the App's own controls when the stylesheets load in the wrong order: nothing. */
const STYLED = [
  { what: "a button", selector: '[data-testid="instructions-row"] .q-btn', props: ["paddingLeft", "borderTopWidth"] },
  { what: "a row of a card", selector: '[data-testid="instructions-row"]', props: ["paddingLeft", "paddingTop"] },
  { what: "the chosen part of a control", selector: '[data-testid="general-settings"] .q-choice [aria-checked="true"]', props: ["paddingLeft", "borderTopWidth"] },
]

/** Reads computed styles of the page as it is served; every other check passes on an unstyled page. */
export async function checkStyles(browser, { base, width, height }) {
  const page = await browser.newPage({ viewport: { width, height } })
  let failed = 0
  try {
    await page.goto(`${base}/app-demo/?story#/settings/general`, { waitUntil: "load" })
    for (const { what, selector, props } of STYLED) {
      const element = page.locator(selector).first()
      await element.waitFor({ timeout: 15000 })
      const got = await element.evaluate((node, names) => names.map((name) => [name, getComputedStyle(node)[name]]), props)
      const lost = got.filter(([, value]) => !(Number.parseFloat(value) > 0))
      if (lost.length) failed++
      console.log(`${lost.length ? "FAIL" : "ok  "} styles: ${what} ${got.map(([name, value]) => `${name} ${value}`).join(", ")}`)
    }
  } catch (error) {
    failed++
    console.log(`FAIL styles: ${error instanceof Error ? error.message.split("\n")[0] : error}`)
  } finally {
    await page.close()
  }
  return failed
}
