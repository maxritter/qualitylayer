// Settings › General's one column and New task in a real browser (Implement Defaults 3a-3i): a
// headless Chrome at 1280 px and at 760 px, light and dark, against a temp HOME with Claude Code and
// Codex installed and a task whose Plan waits for its build. Nothing scrolls sideways (measured as
// scrollWidth - clientWidth, so a classic Linux scrollbar does not count), the New task card stays
// inside the window, and a long prompt grows the field to about eight lines and then scrolls.
// Without Chrome the measuring is skipped, unless QUALITYLAYER_REQUIRE_RENDER=1 (as CI sets it).
// QUALITYLAYER_SHOT=<prefix> saves a screenshot of every state, named for the artifact's frames.

import { test as bunTest, describe, expect } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "@playwright/test"
import type { Config } from "../../src/core/config-values.ts"
import { findChrome, launchChrome, type Page, pairedUrl, skipAppTour } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import {
  openOptionsScript,
  type PlanControlTask,
  planApprovalLabel,
} from "../helpers/launch-options.ts"
import { leaveAtPlan, runAgent, SCRIPTED_PLAN, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const executable = findChrome()
const skip = executable === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1"

// Every case builds a repository, task and App of its own (the cases change the saved defaults, so
// they cannot share one) and ends them itself, so they run side by side. `repo`, `cockpit` and
// `id` stand for the ones of the case that is running.
type Own = { repo: TmpRepo; cockpit: Cockpit; id: string }
const running = new AsyncLocalStorage<Own>()
const repo = new Proxy({} as TmpRepo, {
  get: (_, key) => Reflect.get((running.getStore() as Own).repo, key),
})
const cockpit = new Proxy({} as Cockpit, {
  get: (_, key) => Reflect.get((running.getStore() as Own).cockpit, key),
})
const caseId = () => (running.getStore() as Own).id
const inItsOwnFixture = (body: () => Promise<unknown>) => async () => {
  const fixture = await buildFixture()
  try {
    await running.run(fixture, body)
  } finally {
    await fixture.cockpit.kill()
    fixture.repo.cleanup()
  }
}
const test = Object.assign(
  (name: string, body: () => Promise<unknown>, timeout?: number) =>
    bunTest.concurrent(name, inItsOwnFixture(body), timeout),
  {
    skipIf: (skipped: boolean) => (name: string, body: () => Promise<unknown>, timeout?: number) =>
      bunTest.concurrent.skipIf(skipped)(name, inItsOwnFixture(body), timeout),
  },
)

async function buildFixture(): Promise<Own> {
  await ensureBuilt()
  const repo = await tmpRepo()
  // This layout fixture uses two agents; the other executable stand-ins are disabled.
  mkdirSync(join(repo.home, ".claude"), { recursive: true })
  mkdirSync(join(repo.home, ".codex"), { recursive: true })
  // Claude Code plans it, so Implement Start offers the session that planned it.
  repo.env.CLAUDECODE = "1"
  const trace = await runAgent(repo, "lean secure backend storage", {
    // The Outline is written by the build session, after the start: the Plan's Size line says how
    // many slices there will be; eight keeps the workers case inside one task's size limits.
    plan: SCRIPTED_PLAN.replace("about 2 slices and 3 tasks", "about 8 slices and 24 tasks"),
  })
  expect(trace.final.json).toMatchObject({ stop: "implement" })
  delete repo.env.CLAUDECODE
  const cockpit = await startCockpit(repo)
  expect(
    (
      await cockpit.api("/api/config", {
        method: "PUT",
        body: JSON.stringify({
          agents: {
            pi: { enabled: false },
            opencode: { enabled: false },
            cursor: { enabled: false },
            grok: { enabled: false },
            antigravity: { enabled: false },
            copilot: { enabled: false },
          },
        }),
      })
    ).status,
  ).toBe(200)
  expect(
    ((await cockpit.json("/api/subagents")).agents as { agent: string }[]).map((row) => row.agent),
  ).toEqual(["claude-code", "codex"])
  const id =
    ((await cockpit.json("/api/tasks")).tasks as { id: string; slug: string }[]).find(
      (t) => t.slug === trace.taskSlug,
    )?.id ?? ""
  return { repo, cockpit, id }
}

const settle = () => Bun.sleep(350)

async function shot(page: Page, name: string) {
  if (process.env.QUALITYLAYER_SHOT)
    await Bun.write(`${process.env.QUALITYLAYER_SHOT}-${name}.png`, await page.screenshot())
}

/** The page as the App's own window shows it (`in=app`): the cards are not behind a browser's fold. */
const url = (hash: string) =>
  `${(cockpit as Cockpit).base}/?token=${(cockpit as Cockpit).token}&in=app#${hash}`

const setTheme = (page: Page, theme: "light" | "dark") =>
  page.evaluate(`(() => {
    const root = document.documentElement
    root.dataset.theme = '${theme}'
    root.classList.toggle('dark', ${theme === "dark"})
  })()`)

type Seen = { sideways: number; client: number; outside: string[] }

/** How far the page scrolls sideways, and what pokes out past the window that nothing clips. */
const measure = (page: Page) =>
  page.evaluate<Seen>(`(() => {
    const outside = []
    const clipped = (el) => {
      for (let up = el.parentElement; up !== null && up !== document.body; up = up.parentElement) {
        if (getComputedStyle(up).overflowX === 'visible') continue
        if (up.getBoundingClientRect().right <= window.innerWidth + 1) return true
      }
      return false
    }
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('[data-slot="tooltip-content"]')) continue
      const box = el.getBoundingClientRect()
      if (box.width > 0 && box.right > window.innerWidth + 1 && !clipped(el))
        outside.push(el.tagName + '.' + String(el.className).slice(0, 50) + ' ' + Math.round(box.right))
    }
    return {
      sideways: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
      client: document.documentElement.clientWidth,
      outside: outside.slice(0, 12),
    }
  })()`)

/** Click the first element matching `selector` whose text includes `text`. */
const clickText = (page: Page, selector: string, text: string) =>
  page.evaluate(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text)}))
    if (!el) throw new Error('nothing to click: ' + ${JSON.stringify(text)})
    el.click()
  })()`)

/** The picker named `label`, as the page finds it (a setting that differs from its default says so). */
const PICKER = (label: string) =>
  `[...document.querySelectorAll('[role="combobox"]')].find((node) => [${JSON.stringify(label)}, ${JSON.stringify(`${label} (changed from default)`)}].includes(node.getAttribute('aria-label')))`

/**
 * Open a picker's menu the way the keyboard does. The agent and model pickers stay disabled while the
 * App reads which agents and models this machine has, and a disabled control takes neither focus nor
 * a key press: on the Windows nightly, where that read takes seconds, the key press was lost on every
 * attempt (no picker focused, none expanded, nothing changed in the page). A person waits for the
 * picker to be usable too, so the key press waits for it.
 */
async function openPick(page: Page, label: string) {
  await page
    .waitFor(
      `(() => { const el = ${PICKER(label)}; return !!el && !el.disabled && !el.hasAttribute('data-disabled') && el.getAttribute('aria-disabled') !== 'true' })()`,
    )
    .catch(async (error) => {
      const state = await page.evaluate<string>(
        `(() => { const el = ${PICKER(label)}; return el ? 'disabled=' + el.disabled + ' data-disabled=' + el.hasAttribute('data-disabled') + ' aria-disabled=' + el.getAttribute('aria-disabled') : 'missing' })()`,
      )
      throw new Error(`the "${label}" picker never became usable (${state})`, { cause: error })
    })
  await page.evaluate(`(() => {
    const el = ${PICKER(label)}
    el.focus()
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  })()`)
}

/** An option of a menu that is open: a menu still fading out keeps its options for a moment. */
const LIVE_OPTION = '[role="option"]:not([data-closed] [role="option"])'

async function pick(page: Page, label: string, option: string) {
  await openPick(page, label)
  await page
    .waitFor(`document.querySelector(${JSON.stringify(LIVE_OPTION)})`)
    .catch(async (error) => {
      // Say which picker did not open and how every picker stood, so a key press that the page
      // ignored is told from a menu that closed again.
      const pickers = await page.evaluate<string>(
        `[...document.querySelectorAll('[role="combobox"]')].map((node) => node.getAttribute('aria-label') + ' expanded=' + node.getAttribute('aria-expanded') + ' disabled=' + node.disabled + ' focused=' + (node === document.activeElement)).join(' | ')`,
      )
      throw new Error(
        `the "${label}" picker showed no option for "${option}"; pickers: ${pickers}`,
        {
          cause: error,
        },
      )
    })
  await clickText(page, LIVE_OPTION, option)
}

/**
 * Choose where the agent runs in a launch card, when the card offers the choice: the start card's
 * labelled radio inputs (In the App, In my own agent), or a segmented control's radios.
 */
async function where(page: Page, selector: string, destination: "app" | "terminal") {
  await page.evaluate(openOptionsScript(selector))
  const words = destination === "app" ? "In the App" : "In my own agent"
  const input = `${selector} input[type="radio"][value="${destination}"]`
  const radios = `${selector} [role="radio"]`
  if (
    await page.evaluate<boolean>(
      `[...document.querySelectorAll(${JSON.stringify(radios)})].some((e) => e.textContent.includes(${JSON.stringify(words)}))`,
    )
  )
    await clickText(page, radios, words)
  else if (await page.evaluate<boolean>(`!!document.querySelector(${JSON.stringify(input)})`))
    await page.click(`${selector} label:has(input[type="radio"][value="${destination}"])`)
}

const terminal = (page: Page, selector: string) => where(page, selector, "terminal")

/** Read the saved settings after a completed copy. */
async function remembered() {
  return (await (cockpit as Cockpit).json("/api/config")).config as Config
}

/** A successful terminal copy updates only its complete launch record, with a nondecreasing time. */
async function rememberedTerminalPlanning(page: Page, before: Config, submittedAt: number) {
  await page.waitFor(
    `(async()=> { const last=(await (await fetch('/api/config')).json()).config.planning.lastStart; return typeof last?.at==='number'&&last.at>=${submittedAt} })()`,
  )
  const after = await remembered()
  const at = after.planning.lastStart?.at
  if (typeof at !== "number") throw new Error("The successful planning copy has no saved time")
  expect(at).toBeGreaterThanOrEqual(submittedAt)
  expect(at).toBeGreaterThanOrEqual(before.planning.lastStart?.at ?? 0)
  expect(after).toEqual({
    ...before,
    planning: {
      ...before.planning,
      lastStart: {
        at,
        agent: "other",
        model: "",
        effort: "",
        perm: "own",
        permMode: "",
        runWhere: "terminal",
        works: "checkout",
      },
    },
  })
  return after
}

/** Replace the clipboard write with a capture, so a copy can be read back without permissions. */
const captureClipboard = (page: Page) =>
  page.evaluate(`(() => {
    window.__newTaskClipboard = null
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: async (text) => { window.__newTaskClipboard = text },
    })
  })()`)

/** The + opens a menu: Task opens the card. */
async function pickTask(page: Page) {
  await page.waitFor("document.querySelector('.ses-new-mi[data-kind=task]')")
  await page.click('.ses-new-mi[data-kind="task"]')
}

/** Settings take the sidebar's place, so New task is reached from Home. */
async function goHome(page: Page) {
  await page.evaluate("location.hash = '#/'")
  await skipAppTour(page)
  await page.waitFor(
    "document.querySelector('[data-testid=home]')||document.querySelector('[data-testid=first-run],[data-testid=fresh-home]')",
  )
  await page.waitFor("document.querySelector('[data-testid=\"new-task-button\"]')")
}

/** Type into New task's field as a person does: React reads the input event. */
const typeInto = (page: Page, text: string) =>
  page.evaluate(`(() => {
    const field = document.querySelector('[data-testid="new-task-field"]')
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    set.call(field, ${JSON.stringify(text)})
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)

const LONG = Array.from(
  { length: 20 },
  (_, i) => `- line ${i + 1}: keep "$HOME" and \`ticks\``,
).join("\n")

describe("the defaults and New task in a real browser", () => {
  test.skipIf(skip)(
    "launch focus stays with its task across browser Back and returns to a connected Plan opener",
    async () => {
      const taskA = caseId()
      const madeB = await runAgent(repo, "focus task B")
      const madePlan = await runAgent(repo, "focus Plan opener", { gate: leaveAtPlan })
      const tasks = (await cockpit.json("/api/tasks")).tasks as { id: string; slug: string }[]
      const taskB = tasks.find((row) => row.slug === madeB.taskSlug)?.id ?? ""
      const plan = tasks.find((row) => row.slug === madePlan.taskSlug)?.id ?? ""
      expect(taskB).not.toBe("")
      expect(plan).not.toBe("")
      const browser = await chromium.launch({
        executablePath: executable as string,
        headless: true,
      })
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
        await page.goto(await pairedUrl(url(`/task/${encodeURIComponent(taskA)}`)))
        const rowB = page.getByTestId("task-item").filter({ hasText: "focus task B" })
        const rowA = page
          .getByTestId("task-item")
          .filter({ hasText: "lean secure backend storage" })
        await rowB.click()
        await rowA.click()
        const routeIs = (id: string) =>
          page.waitForFunction(
            (wanted) => decodeURIComponent(location.hash).includes(`/task/${wanted}`),
            id,
          )
        await routeIs(taskA)
        const sidebarButton = page.getByTestId("sidebar-button")
        await sidebarButton.waitFor({ state: "visible" })
        if ((await sidebarButton.getAttribute("aria-label")) === "Show the sidebar")
          await sidebarButton.click()
        await page.getByRole("button", { name: "Hide the sidebar", exact: true }).click()
        await page.getByRole("button", { name: "Show the sidebar", exact: true }).click()
        const start = page
          .getByTestId("task-agent-build-ready")
          .getByRole("button", { name: "Start the build", exact: true })
        if (!(await start.isVisible())) {
          if (!(await page.getByTestId("right-sidebar").isVisible()))
            await page.getByTestId("sidebar-button").click()
          const conv = page
            .getByTestId("right-sidebar")
            .getByRole("tab", { name: /^(Agent|Conversation)$/ })
            .first()
          if ((await conv.count()) > 0) await conv.click()
        }
        const originalOpener = await start.elementHandle()
        await start.click()
        const dialog = page.locator(".q-build-launch-dialog")
        await dialog.waitFor({ state: "visible" })
        await page.setViewportSize({ width: 760, height: 900 })
        await page.waitForFunction(() =>
          Boolean(
            document
              .querySelector('[data-testid="right-sidebar"]')
              ?.closest('[data-slot="dialog-content"]'),
          ),
        )
        expect(await originalOpener?.evaluate((button) => button.isConnected)).toBe(true)
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.waitForFunction(() => {
          const side = document.querySelector('[data-testid="right-sidebar"]')
          return side !== null && side.closest('[data-slot="dialog-content"]') === null
        })
        expect(await originalOpener?.evaluate((button) => button.isConnected)).toBe(true)
        const before = await page.evaluate(() => ({
          at: performance.now(),
          hash: location.hash,
          active: document.activeElement?.outerHTML.slice(0, 240),
        }))
        await page.goBack()
        await routeIs(taskB)
        await dialog.waitFor({ state: "hidden" })
        expect(await rowB.getAttribute("aria-current")).toBe("page")
        // Explicit fixture state: a browser navigation can leave focus on the document body.
        await page.evaluate(() => {
          document.body.tabIndex = -1
          document.body.focus()
        })
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        )
        const after = await page.evaluate(() => ({
          at: performance.now(),
          hash: location.hash,
          active: document.activeElement?.outerHTML.slice(0, 240),
          focusedReady: Boolean(
            document.activeElement?.closest('[data-testid="task-agent-build-ready"]'),
          ),
        }))
        expect(after.focusedReady).toBe(false)
        const originalOpenerConnectedAfterBack = await originalOpener?.evaluate(
          (button) => button.isConnected,
        )
        console.info(
          "Cross-task launch focus",
          JSON.stringify({ before, after, originalOpenerConnectedAfterBack }),
        )
        if (!(await start.isVisible())) {
          if (!(await page.getByTestId("right-sidebar").isVisible()))
            await page.getByTestId("sidebar-button").click()
          const conv = page
            .getByTestId("right-sidebar")
            .getByRole("tab", { name: /^(Agent|Conversation)$/ })
            .first()
          if ((await conv.count()) > 0) await conv.click()
        }
        await start.click()
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
        await dialog.waitFor({ state: "hidden" })
        expect(await start.evaluate((button) => button === document.activeElement)).toBe(true)

        await page.getByTestId("task-item").filter({ hasText: "focus Plan opener" }).click()
        await routeIs(plan)
        const planTask = (await cockpit.json(`/api/tasks/${encodeURIComponent(plan)}`))
          .task as PlanControlTask
        expect(planTask.outside?.waiting).not.toBe(true)
        const planOpener = page
          .getByTestId("plan-review-actions")
          .getByRole("button", { name: planApprovalLabel(planTask), exact: true })
        await planOpener.click()
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
        await dialog.waitFor({ state: "hidden" })
        expect(await planOpener.evaluate((button) => button === document.activeElement)).toBe(true)
      } catch (error) {
        const page = browser.contexts()[0]?.pages()[0]
        if (page && process.env.QUALITYLAYER_SHOT)
          await page.screenshot({ path: `${process.env.QUALITYLAYER_SHOT}-cross-task-failed.png` })
        throw error
      } finally {
        await browser.close()
      }
    },
    120_000,
  )
  test.skipIf(skip)(
    "the build launch stays above both task and artifact sidebars for real clicks and keyboard input",
    async () => {
      const slug = decodeURIComponent(caseId().split("~").at(-1) ?? caseId())
      const artifact = "artifacts/launch-layering.html"
      await Bun.write(
        join(taskFolder(repo.repo, slug), artifact),
        '<!doctype html><html lang="en"><head><title>Launch layering</title></head><body><main><h1>Launch layering</h1></main></body></html>',
      )
      const browser = await chromium.launch({
        executablePath: executable as string,
        headless: true,
      })
      try {
        for (const widths of [[760], [1024], [1440], [1024, 760, 1440]])
          for (const theme of ["light", "dark"] as const)
            for (const consumer of ["task", "artifact"] as const) {
              const width = widths[0] as number
              const scenario = widths.join("-")
              expect(
                (
                  await cockpit.api("/api/config", {
                    method: "PUT",
                    body: JSON.stringify({ theme }),
                  })
                ).status,
              ).toBe(200)
              const context = await browser.newContext({ viewport: { width, height: 900 } })
              const page = await context.newPage()
              const errors: string[] = []
              page.on("pageerror", (error) => errors.push(error.message))
              try {
                const route = `/task/${encodeURIComponent(caseId())}${consumer === "artifact" ? `/${encodeURIComponent(artifact)}` : ""}`
                await page.goto(await pairedUrl(url(route)))
                if (consumer === "artifact")
                  await page
                    .frameLocator("iframe.dg-frame")
                    .getByRole("heading", { name: "Launch layering", exact: true })
                    .waitFor({ state: "visible" })
                const sidebar = page.getByTestId("sidebar-button")
                await sidebar.waitFor({ state: "visible" })
                if ((await sidebar.getAttribute("aria-label")) === "Show the sidebar")
                  await sidebar.click()
                const start = page
                  .getByTestId("task-agent-build-ready")
                  .getByRole("button", { name: "Start the build", exact: true })
                if (!(await start.isVisible())) {
                  if (!(await page.getByTestId("right-sidebar").isVisible()))
                    await page.getByTestId("sidebar-button").click()
                  const conv = page
                    .getByTestId("right-sidebar")
                    .getByRole("tab", { name: /^(Agent|Conversation)$/ })
                    .first()
                  if ((await conv.count()) > 0) await conv.click()
                }
                await start.click()
                const dialog = page.locator(".q-build-launch-dialog")
                await dialog.waitFor({ state: "visible" })
                const cancel = dialog.locator("button").filter({ hasText: /^Cancel$/ })
                await cancel.waitFor({ state: "visible" })
                expect(
                  await dialog.evaluate((node) => {
                    const active = document.activeElement
                    return (
                      active !== null &&
                      node.contains(active) &&
                      active !== node &&
                      !active.closest('[data-slot="dialog-close"]') &&
                      active.textContent?.trim() !== "Cancel"
                    )
                  }),
                ).toBe(true)
                for (const resized of widths) {
                  await page.setViewportSize({ width: resized, height: 900 })
                  await page.waitForFunction(async (wanted) => {
                    let previous = ""
                    for (let frame = 0; frame < 3; frame++) {
                      await new Promise((resolve) => requestAnimationFrame(resolve))
                      const rail = document.querySelector('[data-testid="right-sidebar"]')
                      const popup = document.querySelector(".q-build-launch-dialog")
                      if (!rail || !popup || innerWidth !== wanted) return false
                      const sheet = rail.closest('[data-slot="dialog-content"]')
                      const box = rail.getBoundingClientRect()
                      const compact = wanted <= 820
                      // The resized viewport is ready only after React moves the actual sidebar.
                      if (
                        (compact ? sheet === null || sheet === popup : sheet !== null) ||
                        box.width <= 0 ||
                        box.height <= 0 ||
                        (compact && (box.width > 400 || Math.abs(box.right - innerWidth) > 1)) ||
                        [popup, ...(sheet ? [sheet] : [])].some((node) =>
                          node
                            .getAnimations()
                            .some((animation) => animation.playState === "running"),
                        )
                      )
                        return false
                      const current = JSON.stringify({
                        compact,
                        sheet: sheet !== null,
                        left: box.left,
                        right: box.right,
                        width: box.width,
                        height: box.height,
                      })
                      if (previous && current !== previous) return false
                      previous = current
                    }
                    return true
                  }, resized)
                  await page
                    .getByRole("dialog", { name: "Start the build", exact: true })
                    .waitFor({ state: "visible", timeout: 5000 })
                  const hit = await cancel.evaluate((button) => {
                    const box = button.getBoundingClientRect()
                    const target = document.elementFromPoint(
                      box.left + box.width / 2,
                      box.top + box.height / 2,
                    )
                    return {
                      receivesPointer:
                        target !== null && (target === button || button.contains(target)),
                      target: target
                        ?.closest("[data-testid], [data-slot]")
                        ?.outerHTML.slice(0, 240),
                    }
                  })
                  expect(
                    hit.receivesPointer,
                    JSON.stringify({ scenario, resized, theme, consumer, hit }),
                  ).toBe(true)
                  // Reading the workspace can enable Start the build between the two cycles.
                  await dialog.locator('[data-testid="step-main"]:enabled').waitFor()
                  const focused = () =>
                    dialog.evaluate((node) => {
                      const active = document.activeElement
                      if (!active || !node.contains(active)) return -1
                      return [...node.querySelectorAll("*")].indexOf(active)
                    })
                  const initial = await focused()
                  expect(initial).toBeGreaterThanOrEqual(0)
                  const cycle = async (key: "Tab" | "Shift+Tab") => {
                    const stops = [initial]
                    for (let move = 0; move < 40; move++) {
                      await page.keyboard.press(key)
                      const at = await focused()
                      expect(at).toBeGreaterThanOrEqual(0)
                      if (at === initial) return stops
                      expect(stops).not.toContain(at)
                      stops.push(at)
                    }
                    throw new Error(`The launch dialog did not cycle ${key} within 40 controls`)
                  }
                  const forward = await cycle("Tab")
                  expect(forward.length).toBeGreaterThan(1)
                  expect(await cycle("Shift+Tab")).toEqual([initial, ...forward.slice(1).reverse()])
                  if (process.env.QUALITYLAYER_SHOT)
                    await page.screenshot({
                      path: `${process.env.QUALITYLAYER_SHOT}-launch-${consumer}-${scenario}-at-${resized}-${theme}.png`,
                    })
                  console.info(
                    "Launch layering",
                    JSON.stringify({ scenario, resized, theme, consumer, hit, forward }),
                  )
                }
                for (const dismissal of ["Cancel", "Escape", "Close", "outside"] as const) {
                  if (dismissal === "Escape") await page.keyboard.press("Escape")
                  else if (dismissal === "outside") await page.mouse.click(8, 450)
                  else await dialog.getByRole("button", { name: dismissal, exact: true }).click()
                  await dialog.waitFor({ state: "hidden" })
                  expect(await page.getByTestId("right-sidebar").isVisible()).toBe(true)
                  await page.waitForFunction(
                    () =>
                      document.activeElement?.closest('[data-testid="task-agent-build-ready"]') !==
                      null,
                  )
                  expect(await start.evaluate((button) => button === document.activeElement)).toBe(
                    true,
                  )
                  if (dismissal !== "outside") {
                    if (!(await start.isVisible())) {
                      if (!(await page.getByTestId("right-sidebar").isVisible()))
                        await page.getByTestId("sidebar-button").click()
                      const conv = page
                        .getByTestId("right-sidebar")
                        .getByRole("tab", { name: /^(Agent|Conversation)$/ })
                        .first()
                      if ((await conv.count()) > 0) await conv.click()
                    }
                    await start.click()
                    await dialog.waitFor({ state: "visible" })
                  }
                }
                expect(errors).toEqual([])
              } catch (error) {
                if (process.env.QUALITYLAYER_SHOT)
                  await page.screenshot({
                    path: `${process.env.QUALITYLAYER_SHOT}-launch-failed-${consumer}-${scenario}-${theme}.png`,
                  })
                throw error
              } finally {
                await context.close()
              }
            }
      } finally {
        await browser.close()
      }
    },
    240_000,
  )
  for (const width of [1440, 390])
    for (const theme of ["light", "dark"] as const)
      test.skipIf(skip)(
        `unified General at ${width}×900 in ${theme} fits and keeps controls reachable`,
        async () => {
          const browser = await launchChrome(executable as string, {
            window: { width, height: 900 },
          })
          try {
            const page = await browser.open(url("/settings/general"))
            await page.waitFor("document.querySelector('[data-testid=\"security-data-group\"]')")
            await setTheme(page, theme)
            await settle()
            const seen = await measure(page)
            expect({ sideways: seen.sideways, outside: seen.outside }).toEqual({
              sideways: 0,
              outside: [],
            })
            // One calm column: the groups in order, and the last one reachable by scrolling.
            const groups = await page.evaluate<string[]>(
              "[...document.querySelectorAll('.q-sgs > .q-sg h2')].map((h) => h.textContent)",
            )
            expect(groups).toEqual(["New tasks", "Your agent", "Security data"])
            // Approval cadence, handover, reviews and scans moved into the Standard factory: one link there.
            expect(
              await page.evaluate<boolean>(
                "!!document.querySelector('[data-testid=\"standard-defaults-link\"] a.q-btn')",
              ),
            ).toBe(true)
            // Inside the window, to the pixel: a scroll lands on a fractional offset (-0.45 px is in view).
            const reachable = (testid: string) =>
              page.evaluate<boolean>(
                `(() => { const el = document.querySelector('[data-testid="${testid}"]'); el.scrollIntoView(); const r = el.getBoundingClientRect(); return r.top >= -1 && r.bottom <= window.innerHeight + 1 })()`,
              )
            expect(await reachable("security-data-group")).toBe(true)
            // Approve in is a two-way In the App | In my own agent control, saved at once.
            const approveIn = `[...document.querySelectorAll('[role="radiogroup"][aria-label="Approve in"] [role="radio"]')].find((b) => b.textContent?.trim() === "In my own agent")`
            await page.evaluate(`${approveIn}?.click()`)
            await page
              .waitFor(`${approveIn}?.getAttribute('aria-checked') === 'true'`, 5000)
              .catch(() => {})
            expect(
              await page.evaluate<string | null>(
                `${approveIn}?.getAttribute('aria-checked') ?? null`,
              ),
            ).toBe("true")
            expect(((await cockpit.json("/api/config")).config as Config).approvals).toBe(
              "terminal",
            )
            await shot(page, `unified-settings-${width}-${theme}`)
            // Notifications retains its local sound control after the Feedback tab was removed.
            await page.evaluate("location.hash = '#/settings/notifications'")
            await page.waitFor("document.querySelector('[data-testid=\"notification-sound\"]')")
            expect(await reachable("notification-sound")).toBe(true)
            expect(
              await page.evaluate<boolean>(
                "document.querySelector('[data-testid=\"sidebar-auto-open\"]') === null",
              ),
            ).toBe(true)
            expect(
              await page.evaluate<boolean>(
                "!!document.querySelector('[role=switch][aria-label=\"Play a sound with it\"]')",
              ),
            ).toBe(true)
            expect(page.errors).toEqual([])
          } finally {
            await browser.close()
          }
        },
        60_000,
      )
  for (const width of [1280, 760])
    for (const theme of ["light", "dark"] as const)
      test.skipIf(skip)(
        `at ${width} px in ${theme}: Settings › Workflow and New task never scroll sideways`,
        async () => {
          const browser = await launchChrome(executable as string, {
            window: { width, height: 1000 },
          })
          try {
            const page = await browser.open(url("/settings/workflow"))
            await page.waitFor("document.querySelector('[data-testid=\"in-your-agent\"]')")
            // Where agents run is chosen at each launch, so Settings has no control for it.
            expect(
              await page.evaluate<number>(
                `document.querySelectorAll('[role="radiogroup"][aria-label="Where agents run by default"]').length`,
              ),
            ).toBe(0)
            await setTheme(page, theme)
            await settle()
            const settings = await measure(page)
            expect({ sideways: settings.sideways, outside: settings.outside }).toEqual({
              sideways: 0,
              outside: [],
            })
            if (width === 1280 && theme === "dark") {
              // A terminal copy keeps Settings intact and remembers where the latest launch ran.
              const before = (await (cockpit as Cockpit).json("/api/config")).config as Config
              await goHome(page)
              await page.evaluate(
                `document.querySelector('[data-testid="sidebar"] [data-testid="new-task-button"]').click()`,
              )
              await pickTask(page)
              await page.waitFor("document.querySelector('[data-testid=\"new-task\"]')")
              await terminal(page, '[data-testid="new-task"]')
              await page.waitFor("document.querySelector('[data-testid=new-task-copy]:disabled')")
              expect(
                await page.evaluate<boolean>(
                  "document.querySelector('[data-testid=new-task-command]') === null",
                ),
              ).toBe(true)
              await typeInto(page, "Add rate limits to the public API")
              await page.waitFor(
                "document.querySelector('[data-testid=new-task-command]') && document.querySelector('[data-testid=new-task-copy]:enabled')",
              )
              await captureClipboard(page)
              const submittedAt = await page.evaluate<number>("Date.now()")
              await page.click('[data-testid="new-task-copy"]')
              await page.waitFor("typeof window.__newTaskClipboard === 'string'")
              const saved = await rememberedTerminalPlanning(page, before, submittedAt)
              await page.reload()
              await page.waitFor("document.querySelector('[data-testid=\"new-task-button\"]')")
              await setTheme(page, theme)
              await page.evaluate(
                `document.querySelector('[data-testid="sidebar"] [data-testid="new-task-button"]').click()`,
              )
              await pickTask(page)
              await page.waitFor(
                "[...document.querySelectorAll('[data-testid=new-task] [role=radio]')].find((e) => e.textContent.includes('In my own agent'))?.getAttribute('aria-checked') === 'true'",
              )
              expect(
                await page.evaluate<boolean>(
                  `[...document.querySelectorAll('[data-testid="new-task"] [role=radio]')].find((e) => e.textContent.includes('In my own agent')).getAttribute('aria-checked') === 'true'`,
                ),
              ).toBe(true)
              expect((await (cockpit as Cockpit).json("/api/config")).config).toEqual(saved)
              await settle()
              await shot(page, "3b")
              await page.reload()
              await page.waitFor("document.querySelector('[data-testid=\"new-task-button\"]')")
              await setTheme(page, theme)
              await settle()
            }
            if (width === 760) {
              await settle()
              const codex = await measure(page)
              expect(codex.sideways).toBe(0)
              await shot(page, `settings-${width}-${theme}`)
            }

            const launchConfig = (await (cockpit as Cockpit).json("/api/config")).config as Config
            // New task: "+ New" beside the logo, or in the top bar of a narrow window.
            const button =
              width === 1280
                ? '[data-testid="sidebar"] [data-testid="new-task-button"]'
                : '[data-testid="top-bar"] [data-testid="new-task-button"]'
            await goHome(page)
            await page.evaluate(`document.querySelector('${button}').click()`)
            await pickTask(page)
            await page.waitFor("document.querySelector('[data-testid=\"new-task\"]')")
            // In QualityLayer first: agent, model, effort, the project folder and the branch.
            await where(page, '[data-testid="new-task"]', "app")
            await page.waitFor(
              "document.querySelector('[data-testid=new-task] [data-testid=launch-branch]')",
            )
            await typeInto(page, "Add rate limits to the public API")
            await settle()
            /** The card stays inside the window and nothing scrolls sideways. */
            const inside = async () => {
              const card = await page.evaluate<{ left: number; right: number; bottom: number }>(
                `(() => { const r = document.querySelector('[data-testid="new-task"]').getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom } })()`,
              )
              expect(card.left).toBeGreaterThanOrEqual(0)
              expect(card.right).toBeLessThanOrEqual(width)
              expect(card.bottom).toBeLessThanOrEqual(1000)
              const open = await measure(page)
              expect({ sideways: open.sideways, outside: open.outside }).toEqual({
                sideways: 0,
                outside: [],
              })
            }
            await inside()
            if (width === 1280 && theme === "light") {
              await pick(page, "New task: agent", "Codex")
              // The model and effort wait under Options.
              await page.evaluate(openOptionsScript('[data-testid="new-task"]'))
              await pick(page, "New task: effort", "Medium")
              await openPick(page, "New task: planner")
              await page.waitFor(`document.querySelector(${JSON.stringify(LIVE_OPTION)})`)
              const model = await page.evaluate<string>(
                `(() => { const option=[...document.querySelectorAll(${JSON.stringify(LIVE_OPTION)})].find(node=>!node.hasAttribute('data-selected')&&node.getAttribute('aria-disabled')!=='true'); if(!option) throw new Error('No alternate model'); const label=option.cloneNode(true);label.querySelectorAll('.q-start-mi-note,.q-start-mi-mark').forEach(node=>node.remove());return label.textContent.trim() })()`,
              )
              await clickText(page, LIVE_OPTION, model)
              expect(
                await page.evaluate<string>(
                  "document.querySelector('[role=combobox][aria-label^=\"New task: planner\"]').textContent",
                ),
              ).toContain(model)
              expect(
                await page.evaluate<string>(
                  "document.querySelector('[role=combobox][aria-label^=\"New task: effort\"]').textContent",
                ),
              ).toContain("Medium")
              await settle()
              await shot(page, "3e")
            }
            if (width === 1280 && theme === "dark") await shot(page, "3f")
            if (width === 760 && theme === "light") {
              await pick(page, "New task: agent", "Codex")
              await pick(page, "Project / folder", (repo as TmpRepo).repo)
              await page.waitFor(
                `document.querySelector('[data-testid=new-task] [role=combobox][aria-label="Project / folder"]').textContent.includes(${JSON.stringify((repo as TmpRepo).repo)})`,
              )
              // A worktree takes one name; its folder and branch follow from it and are shown.
              await pick(page, "New task: branch", "New worktree")
              await page.waitFor("document.querySelector('[data-testid=new-task-worktree-plan]')")
              expect(
                await page.evaluate<string>(
                  "document.querySelector('[aria-label=\"New task: worktree name\"]').value",
                ),
              ).toBe("add-rate-limits-public-api")
              const plan = await page.evaluate<string>(
                "document.querySelector('[data-testid=new-task-worktree-plan]').textContent",
              )
              // The folder is shown in the system's own spelling (backslashes on Windows).
              expect(plan).toMatch(/\.qualitylayer-worktrees[\\/]/)
              expect(plan).toContain("feat/add-rate-limits-public-api")
              expect(
                await page.evaluate<boolean>(
                  "!!document.querySelector('[aria-label=\"New task: worktree folder\"]')",
                ),
              ).toBe(false)
              await settle()
              await inside()
              await shot(page, "3g")
            }
            expect((await (cockpit as Cockpit).json("/api/config")).config).toEqual(launchConfig)

            // In the terminal the launch is one prompt: no agent, model, effort, folder or branch.
            await terminal(page, '[data-testid="new-task"]')
            await page.waitFor("document.querySelector('[data-testid=new-task-command]')")
            expect(
              await page.evaluate<string[]>(
                "[...document.querySelectorAll('[data-testid=new-task] [role=combobox]')].map(node=>node.getAttribute('aria-label') ?? '')",
              ),
            ).toEqual(["Project / folder"])
            expect(
              await page.evaluate<boolean>(
                "!!document.querySelector('[data-testid=new-task] [data-testid=launch-branch]')",
              ),
            ).toBe(false)
            await settle()
            await inside()

            // A long prompt: the field grows to about eight lines, then scrolls; nothing goes sideways.
            await typeInto(page, LONG)
            await settle()
            const field = await page.evaluate<{ height: number; scroll: number }>(
              `(() => {
                const f = document.querySelector('[data-testid="new-task-field"]')
                return { height: f.getBoundingClientRect().height, scroll: f.scrollHeight }
              })()`,
            )
            expect(field.height).toBeGreaterThan(150)
            expect(field.height).toBeLessThanOrEqual(190)
            expect(field.scroll).toBeGreaterThan(field.height)
            await captureClipboard(page)
            const submittedAt = await page.evaluate<number>("Date.now()")
            await page.click('[data-testid="new-task-copy"]')
            await page.waitFor("typeof window.__newTaskClipboard === 'string'")
            const copied = await page.evaluate<string>("window.__newTaskClipboard")
            // The prompt is the request under the kind's words, nothing else: no project or worktree line.
            expect(copied).toBe(`Using QualityLayer in the terminal, start feature: ${LONG}`)
            expect(
              await page.evaluate<string>(
                "document.querySelector('[data-testid=new-task-field]').value",
              ),
            ).toBe(LONG)
            // The prompt is shown whole, in a box that scrolls instead of growing the card.
            expect(
              await page.evaluate<string>(
                "document.querySelector('[data-testid=new-task-command]').textContent",
              ),
            ).toBe(copied)
            const prompt = await page.evaluate<{ client: number; scroll: number }>(
              "(() => { const body = document.querySelector('[data-testid=new-task] .q-launch-prompt-body'); return { client: body.clientHeight, scroll: body.scrollHeight } })()",
            )
            expect(prompt.client).toBeLessThanOrEqual(200)
            expect(prompt.scroll).toBeGreaterThan(prompt.client)
            await rememberedTerminalPlanning(page, launchConfig, submittedAt)
            await inside()
            const long = await measure(page)
            expect({ sideways: long.sideways, outside: long.outside }).toEqual({
              sideways: 0,
              outside: [],
            })
            await shot(page, `new-task-long-${width}-${theme}`)
            expect(page.errors).toEqual([])
          } finally {
            await browser.close()
          }
        },
        120_000,
      )

  test.skipIf(skip)(
    "the approved build's fresh terminal request keeps global defaults and copies the shown request at 1280 and 760 px",
    async () => {
      for (const width of [1280, 760]) {
        const browser = await launchChrome(executable as string, {
          window: { width, height: 760 },
        })
        try {
          await browser.allowClipboard((cockpit as Cockpit).base)
          // A task opens on its approved Plan; the build handoff lives on Implement.
          const page = await browser.open(url(`/task/${encodeURIComponent(caseId())}`))
          await page.waitFor(
            "[...document.querySelectorAll('.q-tab')].some(button=>button.textContent.trim()==='Implement')",
          )
          await clickText(page, ".q-tab", "Implement")
          await page.waitFor(`(() => {
            const visible = element => {
              const box = element.getBoundingClientRect();
              return box.width > 0 && box.height > 0 && !element.closest('[inert],[hidden]');
            };
            const view = [...document.querySelectorAll('[data-testid=task-view]')].find(visible);
            if (!view) return false;
            if (view.dataset.rail === 'open') return true;
            const button = [...document.querySelectorAll('[data-testid=sidebar-button][aria-label="Show the sidebar"]')].find(visible);
            if (button && !button.disabled) button.click();
            return false;
          })()`)
          await page.waitFor("document.querySelector('[data-testid=task-agent-build-ready]')")
          await clickText(page, '[data-testid="task-agent-build-ready"] button', "Start the build")
          await page.waitFor("document.querySelector('[data-testid=\"implement-start\"]')")
          // Ready to build opens the actual launch dialog; its copy action must not start a run.
          // In QualityLayer the build card has the agent, model and effort, and the branch.
          await where(page, '[data-testid="implement-start"]', "app")
          await pick(page, "Build: agent", "Claude Code")
          await page.evaluate(openOptionsScript('[data-testid="implement-start"]'))
          await pick(page, "Build: build model", "Sonnet")
          await pick(page, "Build: effort", "Medium")
          expect(
            await page.evaluate<string>(
              "document.querySelector('[role=combobox][aria-label^=\"Build: build model\"]').textContent",
            ),
          ).toContain("Sonnet")
          expect(
            await page.evaluate<string>(
              "document.querySelector('[role=combobox][aria-label^=\"Build: effort\"]').textContent",
            ),
          ).toContain("Medium")
          expect(
            await page.evaluate<boolean>(
              "!!document.querySelector('[data-testid=implement-start] [data-testid=launch-branch]')",
            ),
          ).toBe(true)
          // In the terminal the build is one prompt: no agent, model, effort or branch to choose.
          await terminal(page, '[data-testid="implement-start"]')
          await page.waitFor("document.querySelector('[data-testid=start-command]')")
          await setTheme(page, "light")
          await settle()
          const config = (await (cockpit as Cockpit).json("/api/config")).config as Config
          const lines = await page.evaluate<string[]>(
            `[...document.querySelectorAll('[data-testid="start-first-line"] code')].map((c) => c.textContent)`,
          )
          expect(lines).toEqual([])
          expect(
            await page.evaluate<string>(
              "document.querySelector('[data-testid=implement-start] .q-terminal-handoff-meta > span').textContent.trim().replace(/\\s+/g,' ')",
            ),
          ).toBe("Paste into any agent, or ask in your own words.")
          expect(
            await page.evaluate<string[]>(
              "[...document.querySelectorAll('[data-testid=implement-start] [role=combobox]')].map(node=>node.getAttribute('aria-label') ?? '')",
            ),
          ).toEqual([])
          expect(
            await page.evaluate<boolean>(
              "!!document.querySelector('[data-testid=implement-start] [data-testid=launch-branch]')",
            ),
          ).toBe(false)
          const command = await page.evaluate<string>(
            "document.querySelector('[data-testid=start-command]').textContent",
          )
          expect(command).toBe(
            `Using QualityLayer in the terminal, implement the approved task ${decodeURIComponent(caseId().split("~").at(-1) ?? caseId())}.`,
          )
          const runIds = (await (cockpit as Cockpit).json("/api/agent-runs")).runs as {
            id: string
          }[]
          await page.evaluate(`(() => {
            window.__terminalCopyRequests=[]
            const original=window.fetch
            window.fetch=function(input,init) {
              const path=new URL(input instanceof Request?input.url:String(input),location.href).pathname
              const method=(init?.method??(input instanceof Request?input.method:'GET')).toUpperCase()
              if(method==='POST'&&(path==='/api/agent-runs'||/^\\/api\\/tasks\\/[^/]+\\/start$/.test(path)))
                window.__terminalCopyRequests.push({path,method,body:typeof init?.body==='string'?JSON.parse(init.body):null})
              return original.call(this,input,init)
            }
          })()`)
          await page.evaluate(
            "document.querySelectorAll('[data-testid=implement-start] details.q-outside-copy').forEach(d => { d.open = true })",
          )
          await page.click(
            '[data-testid="implement-start"] .q-launch-prompt [aria-label="Copy this prompt"]',
          )
          await page.waitFor(
            `navigator.clipboard.readText().then(text => text === ${JSON.stringify(command)})`,
          )
          await page.waitFor(
            `(() => {
              const dialog = document.querySelector('.q-build-launch-dialog');
              return !dialog || dialog.getClientRects().length === 0 || getComputedStyle(dialog).visibility === 'hidden';
            })()`,
          )
          expect(await page.evaluate<string>("navigator.clipboard.readText()")).toBe(command)
          const transport = await page.evaluate<{ path: string; method: string; body: unknown }[]>(
            "window.__terminalCopyRequests",
          )
          expect(transport.filter((request) => request.path === "/api/agent-runs")).toEqual([])
          const choices = transport.filter(
            (request) => request.path === `/api/tasks/${encodeURIComponent(caseId())}/start`,
          )
          expect(choices).toHaveLength(1)
          expect(choices[0]).toMatchObject({
            method: "POST",
            // The terminal prompt carries no model or effort: the record is the other-agent one.
            body: {
              agent: "other",
              answers: "terminal",
              orchestrator: null,
              workers: null,
              effort: null,
              where: "new",
            },
          })
          expect(
            ((await (cockpit as Cockpit).json("/api/agent-runs")).runs as { id: string }[])
              .map((run) => run.id)
              .sort(),
          ).toEqual(runIds.map((run) => run.id).sort())
          console.info("Terminal copy transport witness", JSON.stringify({ width, transport }))
          // The explicit terminal copy preserves every saved setting.
          expect(await remembered()).toEqual(config)
          const seen = await measure(page)
          expect({ sideways: seen.sideways, outside: seen.outside }).toEqual({
            sideways: 0,
            outside: [],
          })
          if (width === 1280) await shot(page, "3i")
          else await shot(page, "implement-start-760")
          if (page.errorEvents.length)
            console.info("Browser error events", JSON.stringify(page.errorEvents))
          expect(page.errors).toEqual([])
        } finally {
          await browser.close()
        }
      }
    },
    120_000,
  )
})
