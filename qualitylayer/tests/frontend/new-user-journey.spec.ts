import { fileURLToPath } from "node:url"
import { type Page, test, expect as waitFor } from "@playwright/test"
import { tourStops } from "../../src/ui/tour/stops.ts"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"

// Each stop loads the whole App again: on a busy machine that takes longer than the usual 5 s.
const expect = waitFor.configure({ timeout: 20_000 })

// Vite serves the actual source entries. Only the bootstrap transport is supplied here;
// the production server's lazy tour.js route is qualified separately.
async function sourceTour(page: Page) {
  const unexpected: string[] = []
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url())
    if (url.hostname !== "127.0.0.1" || /^\/(api|stream|run)(\/|$)/.test(url.pathname)) {
      unexpected.push(route.request().url())
      return route.abort()
    }
    return route.fallback()
  })
  await page.route("**/api/identity", (route) => {
    expect(route.request().method()).toBe("GET")
    const tier = new URL(route.request().headers().referer || page.url()).searchParams.get("tier")
    return route.fulfill({
      json: { state: "active", tier: tier === "team" ? "team" : "trial", daysLeft: 7 },
    })
  })
  const source = fileURLToPath(new URL("../../src/ui", import.meta.url))
  const preamble = `<script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script>`
  await page.route("**/tour.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `export {mount} from '/@fs${source}/tour/entry.tsx'`,
    }),
  )
  await page.route(
    (url) => url.pathname === "/",
    (route) => {
      const url = new URL(route.request().url())
      if (url.pathname !== "/") return route.continue()
      const touring = url.searchParams.has("tour")
      const script = touring ? `/@fs${source}/main.tsx` : "/qualitylayer-cockpit-demo.tsx"
      const firstRun = touring
        ? ""
        : `<script>history.replaceState(null,'','/?screen=first-run'+location.hash)</script>`
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">${preamble}</head><body><div id="root"></div>${firstRun}<script type="module" src="${script}"></script></body></html>`,
      })
    },
  )
  await page.emulateMedia({ reducedMotion: "reduce" })
  return unexpected
}

const LABELS = [
  "Needs you",
  "New task",
  "Board",
  "Questions",
  "Plan",
  "Start the build",
  "Follow the build",
  "Agent and files",
  "Report",
  "Verify",
  "Approve the change",
  "Chat",
  "Artifacts",
  "Open an artifact",
  "Factories",
  "Settings",
  "Usage",
]

/** Whether two boxes share any area. */
const overlap = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** The ring and the card of the stop on show, and the unit the stop names, as the browser lays them out. */
async function shown(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const box = (element: Element | null) => {
      const r = element?.getBoundingClientRect()
      return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null
    }
    return {
      ring: box(document.querySelector(".q-tour-ring")),
      card: box(document.querySelector(".q-tour-tip")),
      unit: box(document.querySelector(sel)),
      window: { w: innerWidth, h: innerHeight },
    }
  }, selector)
}

test("first task, connected tour, real approval/build and retained return", async ({
  page,
}, info) => {
  const unexpected = await sourceTour(page)
  // Every stop of the Full tour with four page loads: about 30 s on a busy machine.
  test.setTimeout(90_000)
  const errors: string[] = [],
    writes: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("request", (request) => {
    if (request.method() !== "GET") writes.push(request.url())
  })
  await page.addInitScript(() => {
    if (window !== window.top) return
    if (!localStorage.getItem("qualitylayer-first-task-draft-v1"))
      localStorage.setItem(
        "qualitylayer-first-task-draft-v1",
        JSON.stringify({ request: "Retain my first request", agent: "codex", terminalOpen: true }),
      )
  })
  await page.goto("/app-demo/?screen=first-run")
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome")
  await expect(
    page.getByRole("button", { name: "Use my terminal instead", exact: true }),
  ).toHaveCount(0)
  await expect(page.getByTestId("first-command")).toHaveCount(0)
  await page.screenshot({ path: info.outputPath("first-run-home.png") })
  await page.getByRole("button", { name: "Start your first task", exact: true }).click()
  const newTask = page.getByTestId("new-task")
  await expect(newTask).toHaveAttribute("data-agent", "codex")
  await expect(newTask.getByTestId("new-task-field")).toHaveValue("Retain my first request")
  await expect(newTask.getByRole("radio", { name: /^In the App/ })).toBeVisible()
  await expect(newTask.getByRole("radio", { name: /^In my own agent/ })).toBeVisible()
  await newTask.getByTestId("new-task-field").fill("Retain my edited first request")
  await page.screenshot({ path: info.outputPath("shared-launch.png") })
  await newTask.getByRole("button", { name: "Close", exact: true }).click()
  await expect(page.getByTestId("first-run")).toBeVisible()
  await page.evaluate(() => {
    localStorage.setItem("qualitylayer-new-user-proof", "personal preference")
    localStorage.setItem(
      "qualitylayer-artifact-favorites-v1",
      JSON.stringify([JSON.stringify(["lasting", "web", "app-model"])]),
    )
  })
  await page.getByRole("button", { name: "Show me around", exact: true }).click()
  const tip = page.locator(".q-tour-tip")
  const ready = () => expect(page.getByTestId("tour")).toHaveAttribute("aria-busy", "false")
  await expect(tip.getByRole("heading")).toHaveText("Needs you")
  const length = tip.getByRole("radiogroup", { name: "Tour length" })
  await expect(length.getByRole("radio", { name: "Short", exact: true })).toBeChecked()
  await expect(tip.locator(".q-tour-count")).toHaveText(`1 of ${tourStops("short").length}`)
  await ready()
  await length.getByRole("radio", { name: "Full", exact: true }).click()
  await expect(tip.locator(".q-tour-count")).toHaveText(`1 of ${LABELS.length}`)
  await ready()
  await length.getByRole("radio", { name: "Short", exact: true }).click()
  await expect(tip.getByRole("heading")).toHaveText("Needs you")
  await expect(tip.locator(".q-tour-count")).toHaveText(`1 of ${tourStops("short").length}`)
  await ready()
  await length.getByRole("radio", { name: "Full", exact: true }).click()
  await expect(length.getByRole("radio", { name: "Full", exact: true })).toBeChecked()
  // The example's two projects: jobs holds its two tasks and identity has none yet.
  const heads = page.getByTestId("project-list").getByTestId("project-head")
  await expect(heads.locator(".pj-name")).toHaveText(["identity", "jobs"])
  await expect(page.getByTestId("project-empty")).toContainText("No tasks yet")
  await expect(page.getByTestId("sidebar").getByTestId("task-item")).toHaveCount(2)
  await expect(page.getByTestId("tour-boundary")).toContainText("No agents start")
  await ready()
  await expect(page.getByTestId("needs-you")).toBeVisible()
  await tip.getByRole("button", { name: "Next", exact: true }).click()
  await expect(tip.getByRole("heading")).toHaveText("New task")
  await ready()
  // New task: the ring is the dialog, which the tour moved left; the card sits to its right.
  const form = await shown(page, "[data-testid=new-task]")
  if (!form.ring || !form.card || !form.unit) throw new Error("The New task stop has no geometry")
  expect(form.card.x).toBeGreaterThanOrEqual(form.ring.x + form.ring.w)
  expect(form.card.x + form.card.w).toBeLessThanOrEqual(form.window.w)
  expect(Math.abs(form.ring.x - (form.unit.x - 6))).toBeLessThanOrEqual(2)
  await page.screenshot({ path: info.outputPath("tour-01-new-task.png") })
  const next = async () => {
    await ready()
    await tip.getByRole("button", { name: "Next", exact: true }).click()
  }
  // The Board: the example project's populated board, the card in the columns' empty lower right
  // corner, clear of every idea card.
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Board")
  await ready()
  await expect(page.locator(".bb-column").first()).toContainText(
    "Export a month of invoices at once",
  )
  await expect(page.getByTestId("board-place")).toHaveAttribute("aria-current", "page")
  const board = await shown(page, ".bb-columns")
  if (!board.ring || !board.card || !board.unit) throw new Error("The Board stop has no geometry")
  expect(board.card.x + board.card.w).toBeLessThanOrEqual(board.ring.x + board.ring.w)
  expect(board.card.y + board.card.h).toBeLessThanOrEqual(board.ring.y + board.ring.h)
  const ideas = await page.evaluate(() =>
    [...document.querySelectorAll(".bb-column .bb-card, .bb-column .bb-next-card")].map((card) => {
      const r = card.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }),
  )
  expect(ideas.length).toBeGreaterThan(4)
  for (const idea of ideas) expect(overlap(idea, board.card)).toBe(false)
  await page.screenshot({ path: info.outputPath("tour-02-board.png") })
  // The card holds still once a stop has arrived: eight frames of the same place.
  await page.evaluate(() => {
    const proof = window as unknown as { still: Promise<{ left: number; top: number }[]> }
    proof.still = new Promise((resolve) => {
      const frames: { left: number; top: number }[] = []
      const sample = () => {
        const card = document.querySelector<HTMLElement>(".q-tour-tip")
        const root = document.querySelector("[data-testid=tour]")
        if (
          card?.querySelector("h2")?.textContent === "Questions" &&
          root?.getAttribute("data-phase") === "rest"
        ) {
          const box = card.getBoundingClientRect()
          frames.push({ left: box.left, top: box.top })
        }
        if (frames.length === 8) resolve(frames)
        else requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
    })
  })
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Questions")
  const still = await page.evaluate(
    () => (window as unknown as { still: Promise<{ left: number; top: number }[]> }).still,
  )
  expect(still).toHaveLength(8)
  for (const frame of still) expect(frame).toEqual(still[0])
  await expect(page.getByTestId("focus-card")).toBeVisible()
  // No agent runs yet: the empty agent sidebar stays closed beside the questions.
  await expect(page.locator("[data-rail=open]")).toHaveCount(0)
  await page.screenshot({ path: info.outputPath("tour-03-questions.png") })
  // Arrow keys and the real Back/Next controls move between connected stops.
  // The arrows move the tour outside editors only: the card's Next holds the focus (a dialog behind the
  // card takes it for its own field while it opens, and the card takes it back), so wait for that first.
  const nextButton = tip.getByRole("button", { name: "Next", exact: true })
  await ready()
  await expect(nextButton).toBeFocused()
  await page.keyboard.press("ArrowLeft")
  await expect(tip.getByRole("heading")).toHaveText("Board")
  await ready()
  await expect(nextButton).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await expect(tip.getByRole("heading")).toHaveText("Questions")
  await ready()
  await tip.getByRole("button", { name: "Back", exact: true }).click()
  await expect(tip.getByRole("heading")).toHaveText("Board")
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Questions")
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Plan")
  await expect(tip).toContainText("You approve")
  await ready()
  const plan = await shown(page, "[data-testid=interaction-topbar]")
  if (!plan.ring || !plan.unit || !plan.card) throw new Error("The Plan stop has no geometry")
  // One rectangle round the task's two rows, inside the window; the card sits under its right end, under
  // Approve Plan.
  expect(plan.ring.y).toBeLessThanOrEqual(6)
  expect(plan.card.y).toBeGreaterThanOrEqual(plan.ring.y + plan.ring.h)
  // The rows reach the window's edge, where the ring stands a few pixels in.
  expect(Math.abs(plan.card.x + plan.card.w - (plan.ring.x + plan.ring.w))).toBeLessThanOrEqual(8)
  await expect(page.getByRole("button", { name: "Approve Plan", exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath("tour-03-plan.png") })
  // The build-choice action opens the launch card before approval, which the tour moved right of the card.
  await page.getByRole("button", { name: "Approve Plan", exact: true }).click()
  // The card of the tour carries the same name; the launch choice is the dialog that is not the card.
  const launch = page.locator(".q-build-launch-dialog")
  await expect(launch).toBeVisible()
  await expect(tip.getByRole("heading")).toHaveText("Start the build")
  await ready()
  await expect(launch.getByRole("radiogroup", { name: "Build: branch" })).toBeVisible()
  const build = await page.evaluate(() => {
    const coach = document.querySelector(".q-tour-tip")?.getBoundingClientRect()
    const ring = document.querySelector(".q-tour-ring")?.getBoundingClientRect()
    const dialog = document.querySelector(".q-build-launch-dialog")
    const box = dialog?.getBoundingClientRect()
    if (!coach || !ring || !dialog || !box) throw new Error("Build tour geometry is unavailable")
    const controls = [
      ...dialog.querySelectorAll<HTMLElement>(
        "button, summary, input:not([type=hidden]):not([aria-hidden=true]), textarea, select, [role=radio], [role=combobox]",
      ),
    ]
      .filter(
        (control) =>
          control.getClientRects().length > 0 &&
          getComputedStyle(control).visibility === "visible" &&
          !control.closest("details:not([open]) > :not(summary)"),
      )
      .map((control) => {
        const r = control.getBoundingClientRect()
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return {
          name: control.getAttribute("aria-label") || control.textContent?.trim(),
          inViewport: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
          clear:
            coach.right <= r.left ||
            coach.left >= r.right ||
            coach.bottom <= r.top ||
            coach.top >= r.bottom,
          hit: hit === control || (!!hit && control.contains(hit)),
        }
      })
    return {
      inViewport:
        box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
      gap: ring.left - coach.right,
      controls,
    }
  })
  expect(build.inViewport).toBe(true)
  expect(build.gap).toBeGreaterThanOrEqual(12)
  expect(build.controls.length).toBeGreaterThanOrEqual(8)
  for (const control of build.controls)
    expect(control, control.name || "build control").toMatchObject({
      inViewport: true,
      clear: true,
      hit: true,
    })
  await page.screenshot({ path: info.outputPath("tour-04-build.png") })
  await launch.getByRole("button", { name: "Approve & start", exact: true }).click()
  // The example's own synthetic agent runs; nothing real starts. The agent stands beside the steps.
  await expect(page.getByTestId("agent-window")).toBeVisible()
  await expect(tip.getByRole("heading")).toHaveText("Follow the build")
  await expect(page.getByRole("tab", { name: CONVERSATION_TAB })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await ready()
  // The ring stands round the build's steps with their List or Graph switch; the card is beside them.
  const steps = await shown(page, "[data-testid=build-page] section[aria-label=Steps]")
  if (!steps.ring || !steps.card || !steps.unit) throw new Error("The build stop has no geometry")
  expect(steps.ring.x).toBeLessThanOrEqual(steps.unit.x)
  expect(overlap(steps.card, steps.unit)).toBe(false)
  await expect(page.getByRole("radiogroup", { name: "Steps view" })).toBeVisible()
  await page.screenshot({ path: info.outputPath("tour-05-conversation.png") })
  // A key typed in the message box stays there; the arrows only move the tour outside editors.
  await page.getByRole("textbox", { name: /Message Claude Code/ }).focus()
  await page.keyboard.press("ArrowLeft")
  await expect(tip.getByRole("heading")).toHaveText("Follow the build")
  await tip.getByRole("button", { name: "Next", exact: true }).focus()
  await page.getByRole("tab", { name: "Terminal", exact: true }).click()
  await expect(tip.getByRole("heading")).toHaveText("Follow the build")
  await expect(page.getByRole("tab", { name: "Terminal", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await ready()
  await page.screenshot({ path: info.outputPath("tour-06-terminal.png") })
  await page.getByRole("tab", { name: CONVERSATION_TAB }).click()
  await expect(page.getByRole("tab", { name: CONVERSATION_TAB })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Agent and files")
  await expect(page.locator("#rs-tab-files")).toHaveAttribute("aria-selected", "true")
  await ready()
  const rail = await shown(page, "[data-testid=right-sidebar]")
  if (!rail.ring || !rail.unit) throw new Error("The Agent and files stop has no geometry")
  // The ring frames the whole sidebar.
  expect(rail.ring.x).toBeLessThanOrEqual(rail.unit.x)
  expect(rail.ring.y + rail.ring.h).toBeGreaterThanOrEqual(
    Math.min(rail.unit.y + rail.unit.h, rail.window.h - 6) - 2,
  )
  await page.screenshot({ path: info.outputPath("tour-07-files.png") })
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Report")
  await expect(page.getByTestId("feedback-sheet")).toBeVisible()
  await expect(page.getByTestId("shell")).toHaveAttribute("data-nav", "open")
  await ready()
  // The card sits beside the whole sheet, over none of its fields.
  const report = await shown(page, "[data-testid=feedback-sheet]")
  if (!report.card || !report.unit) throw new Error("The Report stop has no geometry")
  expect(overlap(report.card, report.unit)).toBe(false)
  await page.screenshot({ path: info.outputPath("tour-09-report.png") })
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Verify")
  await expect(page.getByTestId("feedback-sheet")).toHaveCount(0)
  await expect(page.getByTestId("shell")).toHaveAttribute("data-nav", "closed")
  await ready()
  const verify = await shown(page, "[data-testid=stage-list]")
  if (!verify.ring) throw new Error("The Verify stop has no ring")
  // A unit taller than the page is scrolled to its top and only the visible part is ringed.
  expect(verify.ring.y + verify.ring.h).toBeLessThanOrEqual(verify.window.h)
  await page.screenshot({ path: info.outputPath("tour-10-verify.png") })
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Approve the change")
  await expect(tip).toContainText("You approve")
  await ready()
  await expect(page.getByTestId("interaction-topbar")).toBeVisible()
  // The ring stands round the task's two rows; the card sits under them and covers neither.
  const review = await shown(page, "[data-testid=interaction-topbar]")
  if (!review.ring || !review.card || !review.unit)
    throw new Error("The Review stop has no geometry")
  expect(review.card.y).toBeGreaterThanOrEqual(review.ring.y + review.ring.h)
  expect(review.card.x + review.card.w).toBeLessThanOrEqual(review.window.w)
  await page.screenshot({ path: info.outputPath("tour-11-review.png") })
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Chat")
  await expect(page.getByTestId("chat-page")).toBeVisible()
  await ready()
  // Under Convert to task, clear of the conversation's text, which starts at the left.
  const chat = await shown(page, "[data-testid=chat-header]")
  if (!chat.ring || !chat.card) throw new Error("The Chat stop has no geometry")
  expect(chat.card.y).toBeGreaterThanOrEqual(chat.ring.y + chat.ring.h)
  expect(chat.card.x).toBeGreaterThan(chat.window.w / 2)
  await page.screenshot({ path: info.outputPath("tour-12-chat.png") })
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Artifacts")
  await expect(page.getByTestId("artifacts-page")).toBeVisible()
  await ready()
  // Under the library's projects, over none of its rows.
  const library = await shown(page, "[data-testid=artifacts-page] .lib-head")
  if (!library.ring || !library.card) throw new Error("The Artifacts stop has no geometry")
  expect(library.card.y).toBeGreaterThanOrEqual(library.ring.y + library.ring.h)
  await page.screenshot({ path: info.outputPath("tour-13-artifacts.png") })
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Open an artifact")
  await expect(page.getByTestId("artifact-canvas")).toBeVisible()
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Factories")
  await ready()
  await expect(page.getByTestId("factories-place")).toBeVisible()
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Settings")
  await ready()
  await expect(page.getByTestId("settings")).toBeVisible()
  // Settings keeps the right of its page free: the card sits beside the agents, over none of them. A small
  // window has no room there: the card takes the list's lower right corner and hides no agent's name.
  const agents = await shown(page, "[data-testid=agent-health]")
  if (!agents.card || !agents.unit) throw new Error("The Settings stop has no geometry")
  if (agents.unit.x + agents.unit.w + agents.card.w < agents.window.w)
    expect(overlap(agents.card, agents.unit)).toBe(false)
  else {
    expect(agents.card.x).toBeGreaterThan(agents.unit.x + agents.unit.w / 2)
    expect(agents.card.y).toBeGreaterThan(agents.unit.y + agents.unit.h / 2)
  }
  await page.screenshot({ path: info.outputPath("tour-16-settings.png") })
  await next()
  await expect(tip.getByRole("heading")).toHaveText("Usage")
  await expect(tip.getByRole("button", { name: "Done", exact: true })).toBeVisible()
  await ready()
  await expect(page.getByTestId("plan-limits")).toBeVisible()
  const limits = await shown(page, "[data-testid=plan-limits]")
  if (!limits.card || !limits.unit) throw new Error("The Usage stop has no geometry")
  expect(overlap(limits.card, limits.unit)).toBe(false)
  await page.screenshot({ path: info.outputPath("tour-17-usage.png") })
  const box = await tip.boundingBox(),
    size = page.viewportSize()
  if (!box || !size) throw new Error("Tour card has no measurable viewport")
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(size.height)
  expect(await tip.locator("h2").allInnerTexts()).toEqual(["Usage"])
  expect(tourStops("full").map((stop) => stop.label)).toEqual(LABELS)
  // Escape ends the tour and keeps the stop: Home offers to continue from it.
  await page.keyboard.press("Escape")
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome")
  await expect(
    page.getByRole("button", {
      name: `Continue the tour · ${LABELS.length} of ${LABELS.length}`,
      exact: true,
    }),
  ).toBeVisible()
  await expect(page.getByRole("button", { name: "Show me around", exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem("qualitylayer-new-user-proof"))).toBe(
    "personal preference",
  )
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("qualitylayer-artifact-favorites-v1") ?? "null"),
    ),
  ).toEqual([JSON.stringify(["lasting", "web", "app-model"])])
  await page.getByRole("button", { name: "Start your first task", exact: true }).click()
  await expect(newTask.getByTestId("new-task-field")).toHaveValue("Retain my edited first request")
  await expect(newTask).toHaveAttribute("data-agent", "codex")
  await newTask.getByRole("button", { name: "Close", exact: true }).click()
  // The example run and the dialogs are gone with the example; the person's own state is back.
  await expect(page.getByTestId("tour")).toHaveCount(0)
  await expect(page.getByTestId("agent-window")).toHaveCount(0)
  // Continue opens the tour at the stop it was left on; Done fades it, returns to Home and celebrates once.
  await page
    .getByRole("button", {
      name: `Continue the tour · ${LABELS.length} of ${LABELS.length}`,
      exact: true,
    })
    .click()
  await expect(tip.getByRole("heading")).toHaveText("Usage")
  await expect(length.getByRole("radio", { name: "Full", exact: true })).toBeChecked()
  await ready()
  await tip.getByRole("button", { name: "Done", exact: true }).click()
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome")
  // The system asks for reduced motion here, so the ending is the gentle one: a ring of sparkles.
  await expect(page.locator(".q-fx")).toHaveAttribute("data-mode", "gentle")
  await expect(page.locator(".q-fx .q-spark")).toHaveCount(12)
  await expect(page.locator(".q-fx")).toHaveCount(0, { timeout: 4000 })
  await expect(page.getByRole("button", { name: "Show me around", exact: true })).toBeVisible()
  await page.goto("/app-demo/?screen=first-run&project-folders=zero")
  await page.getByRole("button", { name: "Start your first task", exact: true }).click()
  await expect(newTask.getByRole("button", { name: "Choose folder…", exact: true })).toBeEnabled()
  await expect(newTask.getByRole("button", { name: "Start planning", exact: true })).toBeDisabled()
  await page.screenshot({ path: info.outputPath("no-project.png") })
  await newTask.getByRole("button", { name: "Close", exact: true }).click()
  expect({ errors, writes, unexpected }).toEqual({ errors: [], writes: [], unexpected: [] })
})

test("Full overrides a system that asks for reduced motion, and Reduced keeps the tour still", async ({
  page,
}) => {
  const unexpected = await sourceTour(page)
  const glide = (name: string) =>
    page.evaluate((selector) => {
      const element = document.querySelector(selector)
      return element ? getComputedStyle(element).transitionDuration : null
    }, name)
  for (const [animations, motion, ring] of [
    ["full", "full", "0.38s"],
    ["reduced", "gentle", "0.12s"],
  ] as const) {
    await page.addInitScript((value) => {
      if (window === window.top) localStorage.setItem("qualitylayer-animations", value)
    }, animations)
    await page.goto("/app-demo/?tour&tier=trial")
    await expect(page.locator(".q-tour-tip")).toBeVisible()
    await expect(page.locator(".q-tour-tip h2")).toHaveText("Needs you")
    await expect(page.getByTestId("tour")).toHaveAttribute("aria-busy", "false")
    await page.locator(".q-tour-tip").getByRole("button", { name: "Next", exact: true }).click()
    // The dialog opens and the ring goes round it before the glide is read.
    await expect(page.getByTestId("new-task")).toBeVisible()
    await expect(page.locator(".q-tour-ring")).toBeVisible()
    // sourceTour emulates reduced motion in the browser; the choice, not the system, decides the draw.
    await expect(page.locator("html")).toHaveAttribute("data-motion", motion)
    expect((await glide(".q-tour-ring")) ?? "").toContain(ring.replace("0.", "0."))
  }
  expect(unexpected).toEqual([])
})

// Found walking the installed App on 2026-12-19: Back from Report left its sheet open over Files, and
// Back from Conversation bounced straight forward again, so Start the build and everything before it
// could not be reached; once fixed, the launch card said "Running in the App" instead of the choice.
test("Back walks every stop to the first, with no sheet left over and the build's choice offered", async ({
  page,
}) => {
  // The whole tour there and back: a shared runner needs more than one test's usual time.
  test.slow()
  const unexpected = await sourceTour(page)
  const tip = page.locator(".q-tour-tip")
  const settled = async (label: string, at: number) => {
    await expect(tip.locator("h2")).toHaveText(label)
    await expect(page.locator(".q-tour-count")).toHaveText(`${at} of ${LABELS.length}`)
    await expect(page.getByTestId("tour")).toHaveAttribute("aria-busy", "false")
  }
  await page.goto("/app-demo/?tour&tier=trial")
  await expect(tip.locator("h2")).toHaveText("Needs you")
  await expect(page.getByTestId("tour")).toHaveAttribute("aria-busy", "false")
  await page.getByTestId("tour-length").getByRole("radio", { name: "Full" }).click()
  await settled("Needs you", 1)
  for (let at = 2; at <= LABELS.indexOf("Verify") + 1; at++) {
    await page.keyboard.press("ArrowRight")
    await settled(LABELS[at - 1] as string, at)
  }
  for (let at = LABELS.indexOf("Verify"); at >= 1; at--) {
    await tip.getByRole("button", { name: "Back", exact: true }).click()
    await settled(LABELS[at - 1] as string, at)
    if (at < LABELS.indexOf("Report") + 1)
      await expect(page.getByTestId("feedback-sheet")).toHaveCount(0)
    if (LABELS[at - 1] === "Start the build") {
      await expect(page.getByRole("button", { name: "Approve & start", exact: true })).toBeVisible()
      await expect(page.getByRole("button", { name: "Open its window", exact: true })).toHaveCount(
        0,
      )
    }
  }
  expect(unexpected).toEqual([])
})

test("blocked snapshot prevents example effects and restore failure waits for safe retry", async ({
  page,
}, info) => {
  const unexpected = await sourceTour(page)
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem
    let blocked = true
    let restoreBlocked = false
    original.call(localStorage, "qualitylayer-return-proof", "kept")
    Storage.prototype.setItem = function (key, value) {
      if (blocked && key === "ql-tour-preferences-v1")
        throw new DOMException("Storage blocked", "SecurityError")
      if (restoreBlocked && key === "qualitylayer-return-proof")
        throw new DOMException("Restore blocked", "SecurityError")
      return original.call(this, key, value)
    }
    Object.assign(window, {
      allowTourStorage: () => {
        blocked = false
      },
      blockTourReturn: (value: boolean) => {
        restoreBlocked = value
      },
    })
  })
  await page.goto("/?tour")
  await expect(
    page.getByRole("heading", { name: "The example could not start safely" }),
  ).toBeVisible()
  await expect(page.getByTestId("shell")).toHaveCount(0)
  await page.screenshot({ path: info.outputPath("snapshot-blocked.png") })
  await page.evaluate(() => (window as unknown as { allowTourStorage(): void }).allowTourStorage())
  await page.getByRole("button", { name: "Retry example", exact: true }).click()
  await expect(page.locator(".q-tour-tip")).toBeVisible()
  await page.evaluate(() =>
    (window as unknown as { blockTourReturn(value: boolean): void }).blockTourReturn(true),
  )
  await page.keyboard.press("Escape")
  await expect(page.getByRole("alert")).toContainText("Could not restore your view yet")
  expect(new URL(page.url()).searchParams.has("tour")).toBe(true)
  await page.screenshot({ path: info.outputPath("restore-blocked.png") })
  await page.evaluate(() =>
    (window as unknown as { blockTourReturn(value: boolean): void }).blockTourReturn(false),
  )
  await page.getByRole("button", { name: "Retry return", exact: true }).click()
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Welcome")
  expect(unexpected).toEqual([])
})
