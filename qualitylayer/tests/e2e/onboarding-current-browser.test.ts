import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { cpus, tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import type { Page } from "@playwright/test"
import { TOUR_STOPS, type TourStop, tourStops } from "../../src/ui/tour/stops.ts"
import { builtUiAssetPath } from "../helpers/built-assets.ts"
import { findChrome } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { CONVERSATION_TAB } from "../helpers/conversation-tab.ts"
import { webExpect as playwrightExpect } from "../helpers/webExpect.ts"

// Starting, pausing and ending the tour are page loads (`window.location.assign` and `replace` in
// App.tsx and tour/entry.tsx): the next page is the whole App booting. The runner draws up to eight of
// them at once, and Playwright's 5 s default ran out while one still loaded (the Continue the tour
// button that Escape brings was on that page a moment later). Each expectation still ends the
// moment its condition holds; this is only how long a loaded runner may take to get there.
const browserExpect = playwrightExpect.configure({ timeout: 45_000 })

// Each profile runs the whole App. Honor the normal runner's explicit worker limit; on macOS CI,
// serialize browser profiles so a 3-core runner is not oversubscribed by concurrent Chromium trees.
const MACOS_CI = process.platform === "darwin" && Boolean(process.env.CI)
const explicitWalks = Number(process.env.QUALITYLAYER_TEST_WORKERS)
const WALKS_AT_ONCE = MACOS_CI
  ? 1
  : Number.isSafeInteger(explicitWalks) && explicitWalks > 0
    ? Math.min(8, explicitWalks)
    : Math.max(2, Math.min(8, Math.floor(cpus().length / 2)))
const tourTest = MACOS_CI ? test : test.concurrent

/** Starts the jobs in order, `width` at a time; the first failure fails the whole, as `Promise.all` does. */
async function inPool(jobs: readonly (() => Promise<unknown>)[], width: number) {
  const remaining = [...jobs]
  const worker = async () => {
    for (let job = remaining.shift(); job !== undefined; job = remaining.shift()) await job()
  }
  await Promise.all(Array.from({ length: Math.min(width, jobs.length) }, worker))
}

/** What one matrix run owns, so the two runs can go side by side and each ends only its own. */
function fixtureScope() {
  const roots: string[] = []
  const resources: (() => Promise<unknown>)[] = []
  async function cleanup() {
    const errors: unknown[] = []
    for (const close of resources.splice(0).reverse()) {
      try {
        await close()
      } catch (error) {
        errors.push(error)
      }
    }
    for (const root of roots.splice(0)) {
      try {
        await rm(root, { recursive: true, force: true })
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length) throw new AggregateError(errors, "Onboarding fixture cleanup failed")
  }
  return { roots, resources, cleanup }
}

async function goToStop(
  page: Page,
  stops: TourStop[],
  id: string,
  record?: (entry: Record<string, unknown>) => Promise<void>,
) {
  const target = stops.findIndex((stop) => stop.id === id)
  if (target < 0) throw new Error(`Missing tour stop ${id}`)
  const tip = page.locator(".q-tour-tip")
  for (let moves = 0; moves < stops.length; moves++) {
    await browserExpect(page.getByTestId("tour")).toHaveAttribute("aria-busy", "false")
    const label = await tip.locator("h2").innerText()
    await record?.({ stage: "go-to-stop", target: id, label, moves })
    const at = stops.findIndex((stop) => stop.label === label)
    if (at < 0) throw new Error(`Unknown tour stop ${label}`)
    if (at === target) return
    await tip.getByRole("button", { name: at < target ? "Next" : "Back", exact: true }).click()
    await browserExpect(tip.locator("h2")).toHaveText(
      stops[at + (at < target ? 1 : -1)]?.label ?? "",
    )
  }
  throw new Error(`Tour did not reach ${id}`)
}

type TourExample = {
  tier: "trial" | "solo" | "team" | "unknown"
  width: number
  theme: "light" | "dark"
  client: "app" | "browser"
}

const DESKTOP_EXAMPLES = [
  { tier: "trial", width: 1024, theme: "light", client: "app" },
  { tier: "solo", width: 1440, theme: "dark", client: "browser" },
  { tier: "team", width: 1024, theme: "dark", client: "app" },
  { tier: "unknown", width: 1440, theme: "light", client: "browser" },
] as const satisfies readonly TourExample[]

const COMPACT_EXAMPLES = [
  { tier: "trial", width: 390, theme: "light", client: "app" },
  { tier: "solo", width: 390, theme: "dark", client: "browser" },
  { tier: "team", width: 390, theme: "dark", client: "app" },
] as const satisfies readonly TourExample[]

async function runTourMatrix(
  examples: readonly TourExample[],
  legacyRevision: boolean,
  expectedIdentityReads: Record<string, number>,
) {
  const scope = fixtureScope()
  try {
    await runTourMatrixIn(scope, examples, legacyRevision, expectedIdentityReads)
  } finally {
    await scope.cleanup()
  }
}

async function runTourMatrixIn(
  { roots, resources, cleanup }: ReturnType<typeof fixtureScope>,
  examples: readonly TourExample[],
  legacyRevision: boolean,
  expectedIdentityReads: Record<string, number>,
) {
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome required")
  const temp = await mkdtemp(join(tmpdir(), "ql-onboarding-browser-"))
  roots.push(temp)
  const output = process.env.QUALITYLAYER_ONBOARDING_EVIDENCE ?? join(temp, "production-browser")
  await mkdir(output, { recursive: true })
  const started = performance.now()
  const events: Record<string, unknown>[] = []
  // The profiles run side by side, each in a page of its own; their diagnostics share one file,
  // written one snapshot at a time.
  let written: Promise<unknown> = Promise.resolve()
  const recordFor = async (profile: unknown, entry: Record<string, unknown>) => {
    if (events.length >= 512) throw new Error("Onboarding diagnostics exceeded their case bound")
    const row = { profile, ...entry, elapsedMs: Math.round(performance.now() - started) }
    events.push(row)
    console.log(JSON.stringify({ fixture: "onboarding", ...row }))
    const snapshot = JSON.stringify({ examples, expectedIdentityReads, events }, null, 2)
    written = written.then(() =>
      writeFile(
        join(output, legacyRevision ? "desktop-progress.json" : "compact-progress.json"),
        snapshot,
      ),
    )
    await written
  }
  const record = (entry: Record<string, unknown>) => recordFor("legacy", entry)
  await record({ stage: "fixture-build-start" })
  const styles = Bun.spawnSync(
    [
      process.execPath,
      resolve(import.meta.dir, "../../node_modules/@tailwindcss/cli/dist/index.mjs"),
      "--input",
      resolve(import.meta.dir, "../../src/ui/globals.css"),
      "--minify",
    ],
    { cwd: resolve(import.meta.dir, "../.."), stdout: "pipe", stderr: "pipe" },
  )
  if (styles.exitCode !== 0) throw new Error(`Source styles failed: ${styles.stderr.toString()}`)
  const built = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "../fixtures/browser/onboarding-tour.tsx")],
    outdir: temp,
    target: "browser",
    format: "esm",
    minify: true,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [
      {
        name: "inline-css",
        setup(build) {
          build.onResolve({ filter: /\.css\?inline$/ }, (args) => ({
            path: resolve(dirname(args.importer), args.path.replace(/\?inline$/, "")),
            namespace: "inline-css",
          }))
          build.onLoad({ filter: /./, namespace: "inline-css" }, async (args) => ({
            contents: `export default ${JSON.stringify(await Bun.file(args.path).text())}`,
            loader: "js",
          }))
        },
      },
    ],
  })
  if (!built.success) throw new AggregateError(built.logs, "Tour fixture build failed")
  const script = await Bun.file(join(temp, "onboarding-tour.js")).text()
  await record({
    stage: "fixture-build-complete",
    jsBytes: Buffer.byteLength(script),
    productionReact: script.includes("Minified React error #"),
    developmentReact: script.includes("You are calling ReactDOMClient.createRoot() on a container"),
  })
  const identityReads = new Map<string, number>()
  const unexpected: string[] = []
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === "/api/identity" && request.method === "GET") {
        const tier =
          new URL(request.headers.get("referer") || "http://localhost").searchParams.get("tier") ??
          "unknown"
        identityReads.set(tier, (identityReads.get(tier) ?? 0) + 1)
        return tier === "unknown"
          ? Response.json({ error: "Illustrative identity unavailable" }, { status: 503 })
          : Response.json({ ok: true, identity: { state: "active", tier } })
      }
      if (path.startsWith("/api/")) {
        unexpected.push(`${request.method} ${path}`)
        return new Response("Unexpected real API call", { status: 500 })
      }
      if (path === "/fixture.js") return new Response(Bun.file(join(temp, "onboarding-tour.js")))
      if (path === "/fixture.css")
        return new Response(Bun.file(join(temp, "onboarding-tour.css")), {
          headers: { "content-type": "text/css" },
        })
      if (path === "/app.css")
        return new Response(styles.stdout.toString(), {
          headers: { "content-type": "text/css" },
        })
      if (path === "/fonts/geist-latin.woff2" || path === "/fonts/geist-mono-latin.woff2")
        return new Response(Bun.file(resolve(import.meta.dir, "../../src/ui", path.slice(1))), {
          headers: { "content-type": "font/woff2" },
        })
      if (
        ["/mermaid.js", "/fragments.js", "/diffs.js", "/diffs-worker.js", "/terminal.js"].includes(
          path,
        )
      )
        return new Response(Bun.file(builtUiAssetPath(`${path.slice(1)}.bundle`)), {
          headers: { "content-type": "text/javascript" },
        })
      if (path !== "/") return new Response("Missing fixture asset", { status: 404 })
      return new Response(
        '<!doctype html><html data-app="1"><head><title>Current onboarding acceptance</title><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/fixture.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
        { headers: { "content-type": "text/html" } },
      )
    },
  })
  resources.push(async () => {
    await server.stop(true)
  })
  const browser = await chromium.launch({ executablePath: chrome, headless: true })
  resources.push(() => browser.close())
  // One browser and one server serve the legacy walk and every profile, which run side by side:
  // each in a browser context and a page of its own, so no profile sees another's cookies,
  // storage or window. A profile starts on a same-origin page that is not the App (the fixture
  // answers 404), where its seed flag is set without the tour starting or the identity being read.
  const openProfile = async (
    record: (entry: Record<string, unknown>) => Promise<void>,
    seeded: boolean,
    width: number,
    height: number,
    colorScheme: "light" | "dark",
  ) => {
    await record({ stage: "reset-profile-start", seeded, width, height, colorScheme })
    const context = await browser.newContext({
      viewport: { width, height },
      colorScheme,
      reducedMotion: "reduce",
    })
    // The profile's earlier-visit state is seeded once per fresh session, and only for a profile
    // that asked for it; the legacy walk starts from nothing, as a first visit does.
    await context.addInitScript(() => {
      if (
        window !== window.top ||
        sessionStorage.getItem("tour-seed") !== "on" ||
        sessionStorage.getItem("tour-context-seeded")
      )
        return
      sessionStorage.setItem("tour-context-seeded", "1")
      localStorage.setItem(
        "ql-tour-content-revision-v1",
        "12.2-workflow-chat-artifacts-team-settings-1",
      )
      localStorage.setItem("qualitylayer-tour-context-kept", "before the tour")
      localStorage.setItem(
        "qualitylayer-first-task-draft-v1",
        JSON.stringify({
          request: "Keep the request from before the tour",
          agent: "codex",
        }),
      )
    })
    const page = await context.newPage()
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    await page.goto(`${server.url.origin}/reset-profile`)
    await page.evaluate((seed) => {
      localStorage.clear()
      sessionStorage.clear()
      if (seed) sessionStorage.setItem("tour-seed", "on")
    }, seeded)
    await record({ stage: "reset-profile-complete" })
    return { page, errors }
  }
  const legacyWalk = async () => {
    const { page: legacy } = await openProfile(record, false, 1440, 900, "light")
    await legacy.goto(`${server.url.origin}/?in=browser&tier=trial#/`)
    // The tour never starts by itself: first-run Home offers it.
    await browserExpect(
      legacy.getByRole("button", { name: "Show me around", exact: true }),
    ).toBeVisible()
    await browserExpect(legacy.getByTestId("tour")).toHaveCount(0)
    await legacy.getByRole("button", { name: "Show me around", exact: true }).click()
    await browserExpect(legacy.locator(".q-tour-tip h2")).toHaveText("Needs you")
    await browserExpect(
      legacy
        .getByRole("radiogroup", { name: "Tour length" })
        .getByRole("radio", { name: "Short", exact: true }),
    ).toBeChecked()
    await browserExpect(legacy.locator(".q-tour-count")).toHaveText(
      `1 of ${tourStops("short").length}`,
    )
    await browserExpect(legacy.locator(".q-tour-body")).toHaveCSS("opacity", "1")
    await browserExpect
      .poll(() => legacy.evaluate(() => localStorage.getItem("ql-tour-content-revision-v1")))
      .toBe("12.2-workflow-chat-artifacts-team-settings-1")
    await legacy.getByRole("button", { name: "Skip tour", exact: true }).click()
    await browserExpect(legacy.getByTestId("tour")).toHaveCount(0)
    await browserExpect(
      legacy.getByRole("button", { name: "Show me around", exact: true }),
    ).toBeVisible()
    await legacy.reload()
    await browserExpect(
      legacy.getByRole("button", { name: "Show me around", exact: true }),
    ).toBeVisible()
    await browserExpect(legacy.getByTestId("tour")).toHaveCount(0)
    await legacy.getByRole("button", { name: "Show me around", exact: true }).click()
    await browserExpect(legacy.locator(".q-tour-tip h2")).toHaveText("Needs you")
    await browserExpect(legacy.getByTestId("tour")).toHaveAttribute("aria-busy", "false")
    await goToStop(legacy, tourStops("short"), "chat", record)
    await browserExpect(legacy.locator(".q-tour-tip h2")).toHaveText("Chat")
    await legacy.keyboard.press("Escape")
    await browserExpect(legacy.getByRole("button", { name: /Continue the tour/ })).toBeVisible()
    await legacy.waitForLoadState("load")
    await legacy.getByRole("button", { name: /Continue the tour/ }).click()
    await browserExpect(legacy.locator(".q-tour-tip h2")).toHaveText("Chat")
    await legacy.getByRole("button", { name: "Skip tour", exact: true }).click()
    await legacy.context().close()
  }
  const runExample = async (example: TourExample) => {
    const record = (entry: Record<string, unknown>) => recordFor(example, entry)
    await record({ stage: "profile-start" })
    const { page, errors } = await openProfile(
      record,
      true,
      example.width,
      example.width === 1024 ? 720 : 900,
      example.theme,
    )
    const preservedReturn = async () => {
      expect(await page.locator("html").getAttribute("data-handover-request")).toBeNull()
      expect(
        await page.evaluate(() => localStorage.getItem("qualitylayer-tour-context-kept")),
      ).toBe("before the tour")
      expect(
        await page.evaluate(
          () =>
            JSON.parse(localStorage.getItem("qualitylayer-first-task-draft-v1") || "null")?.request,
        ),
      ).toBe("Keep the request from before the tour")
    }
    await page.goto(`${server.url.origin}/?in=${example.client}&tier=${example.tier}#/`)
    await record({ stage: "profile-page-loaded" })
    await page.getByRole("button", { name: "Show me around", exact: true }).click()
    await record({ stage: "tour-requested" })
    await browserExpect(page).toHaveURL(new RegExp(`in=${example.client}`))
    expect(new URL(page.url()).searchParams.has("tour")).toBe(true)
    const stops = tourStops("full")
    const short = tourStops("short")
    await page.locator(".q-tour-tip").waitFor()
    await browserExpect(page.locator(".q-tour-tip h2")).toHaveText("Needs you")
    const length = page.getByRole("radiogroup", { name: "Tour length" })
    await browserExpect(length.getByRole("radio", { name: "Short", exact: true })).toBeChecked()
    await browserExpect(page.locator(".q-tour-count")).toHaveText(`1 of ${short.length}`)
    await browserExpect(page.getByTestId("tour")).toHaveAttribute("aria-busy", "false")
    await length.getByRole("radio", { name: "Full", exact: true }).click()
    await browserExpect(length.getByRole("radio", { name: "Full", exact: true })).toBeChecked()
    await page.screenshot({
      path: join(output, `${example.tier}-home-${example.width}-${example.theme}.png`),
    })
    await browserExpect(page.locator(".q-tour-tip h2")).toHaveCSS("font-size", "15px")
    await browserExpect(page.locator(".q-tour-tip h2")).toHaveCSS("font-weight", "600")
    expect(
      await page
        .locator(".q-tour-tip .q-btn.primary")
        .evaluate((button) => getComputedStyle(button).backgroundColor),
    ).not.toBe("rgba(0, 0, 0, 0)")
    await browserExpect(page.locator(".q-tour-count")).toHaveText(`1 of ${stops.length}`)
    expect(stops).toHaveLength(17)
    const assertPaintedReport = async () => {
      const card = page.locator(".q-tour-tip")
      await browserExpect(card.locator("h2")).toHaveText("Report")
      await browserExpect(page.getByTestId("tour")).toHaveAttribute("aria-busy", "false")
      await browserExpect(card.locator(".q-tour-body")).toHaveCSS("opacity", "1")
      await browserExpect(card).toHaveCSS("opacity", "1")
      await browserExpect(page.getByTestId("tour")).toHaveCSS("opacity", "1")
      await browserExpect(card.locator(".q-tour-tx")).toContainText("public GitHub issue")
      await browserExpect(page.getByTestId("feedback-sheet")).toBeVisible()
      const sheetBounds = await page.getByTestId("feedback-sheet").evaluate((sheet) => {
        const box = sheet.getBoundingClientRect()
        return { left: box.left, right: box.right, width: innerWidth }
      })
      expect(sheetBounds.left, "the real reporting form stays on screen").toBeGreaterThanOrEqual(0)
      expect(sheetBounds.right).toBeLessThanOrEqual(sheetBounds.width)
      const measured = await card.evaluate((el) => {
        const box = el.getBoundingClientRect()
        const title = el.querySelector("h2")?.getBoundingClientRect()
        const text = el.querySelector(".q-tour-tx")?.getBoundingClientRect()
        const buttons = [...el.querySelectorAll<HTMLButtonElement>(".acts button")].filter(
          (b) => !b.disabled,
        )
        return {
          painted:
            !!title &&
            !!text &&
            title.height > 0 &&
            text.height > 0 &&
            title.top >= box.top &&
            text.bottom <= box.bottom,
          controls: buttons.length,
          hit: buttons.every((b) => {
            const r = b.getBoundingClientRect()
            return !!document
              .elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
              ?.closest(".q-tour-tip")
          }),
        }
      })
      expect(
        measured.painted,
        "the actual Report title and sentence fit inside the visible card",
      ).toBe(true)
      expect(measured.controls).toBeGreaterThanOrEqual(2)
      expect(measured.hit, "the card controls remain above the reporting modal").toBe(true)
    }
    if (example.width === 390) {
      await browserExpect(page.getByTestId("tour")).toHaveAttribute("aria-busy", "false")
      await goToStop(page, stops, "report", record)
      await assertPaintedReport()
      if (example.tier === "trial") {
        await length.getByRole("radio", { name: "Short", exact: true }).click()
        await browserExpect(page.locator(".q-tour-tip h2")).toHaveText("Follow the build")
        await browserExpect(page.locator(".q-tour-count")).toHaveText(
          `${short.findIndex((stop) => stop.id === "session") + 1} of ${short.length}`,
        )
        await browserExpect(page.getByTestId("tour")).toHaveAttribute("aria-busy", "false")
        await length.getByRole("radio", { name: "Full", exact: true }).click()
        await browserExpect(page.locator(".q-tour-tip h2")).toHaveText("Follow the build")
        await goToStop(page, stops, "report", record)
        await assertPaintedReport()
      }
      await page.screenshot({
        path: join(output, `${example.tier}-report-${example.width}-${example.theme}.png`),
      })
      // Pause through the actual control so numbered deep links retain the Full length.
      await page.keyboard.press("Escape")
      await browserExpect(page.getByRole("button", { name: /Continue the tour/ })).toBeVisible()
      for (const place of ["build", "review"]) {
        const stop = stops.find((item) => item.place === place)
        if (!stop) throw new Error(`Missing compact stop ${place}`)
        await page.goto(
          `${server.url.origin}/?in=${example.client}&tier=${example.tier}&tour=${stops.indexOf(stop)}#/`,
        )
        await browserExpect(page.locator(".q-tour-tip h2")).toHaveText(stop.label)
        await browserExpect(
          page
            .getByRole("radiogroup", { name: "Tour length" })
            .getByRole("radio", { name: "Full", exact: true }),
        ).toBeChecked()
        await browserExpect(page.getByTestId("tour")).toHaveAttribute("aria-busy", "false")
        await browserExpect(page.locator(".q-tour-body")).toHaveCSS("opacity", "1")
        const target = page.locator(stop.sel)
        await browserExpect(target).toBeVisible()
        const box = await target.boundingBox()
        expect(box?.x).toBeGreaterThanOrEqual(0)
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(example.width)
        const measurePainted = (node: Element) => {
          const controls = [...node.querySelectorAll<HTMLElement>("button,input")].map((button) => {
            const box = button.getBoundingClientRect()
            const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
            const css = getComputedStyle(button)
            return {
              text: button.textContent?.trim(),
              disabled: button.matches(":disabled"),
              inert: !!button.closest("[inert]"),
              box: {
                x: box.x,
                y: box.y,
                width: box.width,
                height: box.height,
                bottom: box.bottom,
              },
              css: {
                opacity: css.opacity,
                visibility: css.visibility,
                pointerEvents: css.pointerEvents,
              },
              accessible: button.contains(hit),
              hit: hit
                ? {
                    tag: hit.tagName,
                    id: hit.id,
                    className: String(hit.className),
                    testId: hit.closest("[data-testid]")?.getAttribute("data-testid"),
                    inTip: !!hit.closest(".q-tour-tip"),
                  }
                : null,
            }
          })
          return {
            reachable: controls.some(
              (control) =>
                !control.disabled &&
                control.box.width > 0 &&
                control.box.height > 0 &&
                control.box.y >= 0 &&
                control.box.bottom <= innerHeight &&
                control.accessible,
            ),
            controls,
            stage: document.querySelector<HTMLElement>("[data-testid=step-page]")?.dataset.step,
            hash: location.hash,
            tour: document.querySelector("[data-testid=tour]")?.outerHTML.slice(0, 350),
            tip: document.querySelector(".q-tour-tip")?.getBoundingClientRect().toJSON(),
            ring: document.querySelector(".q-tour-ring")?.getBoundingClientRect().toJSON(),
          }
        }
        const painted = await target.evaluate(measurePainted)
        let control = painted.reachable
        if (!control) {
          await page.evaluate(
            () =>
              new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
          )
          const later = await target.evaluate((node) => ({
            controls: [...node.querySelectorAll<HTMLElement>("button,input")].map((button) => {
              const box = button.getBoundingClientRect()
              const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
              return {
                text: button.textContent?.trim(),
                disabled: button.matches(":disabled"),
                inert: !!button.closest("[inert]"),
                box: box.toJSON(),
                accessible: button.contains(hit),
                inTip: !!hit?.closest(".q-tour-tip"),
              }
            }),
            tip: document.querySelector(".q-tour-tip")?.getBoundingClientRect().toJSON(),
          }))
          await Bun.write(
            join(output, `${example.tier}-${place}-${example.width}-${example.theme}-pointer.json`),
            JSON.stringify(
              { example, place, selector: stop.sel, painted, afterTwoFrames: later },
              null,
              2,
            ),
          )
          await page.screenshot({
            path: join(
              output,
              `${example.tier}-${place}-${example.width}-${example.theme}-pointer.png`,
            ),
          })
        }
        await browserExpect
          .poll(
            async () => {
              await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
              control = (await target.evaluate(measurePainted)).reachable
              return control
            },
            { message: `${place} retains a painted pointer-accessible control`, intervals: [0] },
          )
          .toBe(true)
        expect(control, `${place} retains a painted pointer-accessible control`).toBe(true)
        await page.screenshot({
          path: join(output, `${example.tier}-${place}-${example.width}-${example.theme}.png`),
        })
      }
      await page.keyboard.press("Escape")
      await browserExpect(page.getByRole("button", { name: /Continue the tour/ })).toBeVisible()
      await preservedReturn()
      await page.context().close()
      return
    }
    await browserExpect(page.getByTestId("account")).toBeVisible()
    for (let index = 0; index < stops.length; index++) {
      await record({ stage: "full-tour-stop", index, label: stops[index]?.label })
      const stop = stops[index]
      if (!stop) throw new Error("Missing tour stop")
      await browserExpect.poll(() => page.locator(".q-tour-tip h2").innerText()).toBe(stop.label)
      await browserExpect.poll(() => page.locator(".q-tour-tip [role=status]").count()).toBe(0)
      await browserExpect(page.getByTestId("tour")).toHaveAttribute("aria-busy", "false")
      if (stop.place === "new-task") {
        const clear = await page.evaluate(() => {
          const input = document
            .querySelector("[data-testid=new-task-field]")
            ?.getBoundingClientRect()
          const attachments = document
            .querySelector("[data-testid=new-task] .q-launch-attachments")
            ?.getBoundingClientRect()
          const coach = document.querySelector(".q-tour-tip")?.getBoundingClientRect()
          return (
            !!input &&
            !!attachments &&
            !!coach &&
            (coach.top >= attachments.bottom ||
              coach.bottom <= input.top ||
              coach.left >= input.right ||
              coach.right <= input.left)
          )
        })
        expect(clear, `${example.tier}: request and attachments remain readable`).toBe(true)
        await page.getByTestId("new-task-field").fill("Keep this illustrative request")
      }
      if (
        [
          "new-task",
          "board",
          "chat",
          "artifacts",
          "artifact-viewer",
          "factories",
          "settings",
          "usage",
          "conversation",
          "report",
          "review",
          "home",
        ].includes(stop.place)
      )
        await page.screenshot({
          path: join(output, `${example.tier}-${stop.place}-${example.width}-${example.theme}.png`),
        })
      if (stop.place === "report") await assertPaintedReport()
      if (stop.place === "conversation") {
        await page.getByRole("tab", { name: "Terminal", exact: true }).click()
        await browserExpect(
          page.getByRole("tab", { name: "Terminal", exact: true }),
        ).toHaveAttribute("aria-selected", "true")
        await page.getByRole("tab", { name: CONVERSATION_TAB }).click()
        await browserExpect(page.getByRole("tab", { name: CONVERSATION_TAB })).toHaveAttribute(
          "aria-selected",
          "true",
        )
      }
      if (stop.place === "chat") {
        await browserExpect(page.getByTestId("chat-page")).toBeVisible()
        await browserExpect(
          page.getByRole("button", { name: "Convert to task", exact: true }),
        ).toBeVisible()
      }
      if (stop.place === "artifacts")
        await browserExpect(page.getByTestId("artifacts-page")).toBeVisible()
      if (stop.place === "artifact-viewer")
        await browserExpect(page.getByTestId("artifact-canvas")).toBeVisible()
      if (stop.place === "factories")
        await browserExpect(page.getByTestId("factories-place")).toHaveAttribute(
          "aria-current",
          "page",
        )
      if (stop.place === "settings") await browserExpect(page.getByTestId("settings")).toBeVisible()
      // The example's own Board, populated: its ideas wait in the first column.
      if (stop.place === "board")
        await browserExpect(page.locator(".bb-column").first()).toContainText(
          "Export a month of invoices at once",
        )
      if (stop.place === "usage") await browserExpect(page.getByTestId("plan-limits")).toBeVisible()
      if (stop.place === "plan")
        await page.getByRole("button", { name: "Approve Plan", exact: true }).click()
      else if (stop.place === "build") {
        await page.screenshot({
          path: join(output, `${example.tier}-build-${example.width}-${example.theme}.png`),
        })
        await page.getByRole("combobox", { name: "Build: agent", exact: true }).click()
        await page.getByRole("option", { name: "Claude Code", exact: true }).click()
        await page.getByRole("button", { name: "Approve & start", exact: true }).click()
      } else if (index + 1 < stops.length)
        await page.locator(".q-tour-tip").getByRole("button", { name: "Next", exact: true }).click()
    }
    if (example.tier !== "team") expect(await page.getByTestId("team-space").count()).toBe(0)
    await page.getByRole("button", { name: "Done", exact: true }).click()
    await browserExpect(page.getByTestId("tour")).toHaveCount(0)
    await browserExpect(
      page.getByRole("button", { name: "Show me around", exact: true }),
    ).toBeVisible()
    expect(new URL(page.url()).searchParams.get("in")).toBe(example.client)
    expect(new URL(page.url()).searchParams.has("tour")).toBe(false)
    await browserExpect(
      page.getByText("Opening the QualityLayer App", { exact: true }),
    ).toHaveCount(0)
    await preservedReturn()
    await page.waitForLoadState("load")
    await page.getByRole("button", { name: "Show me around", exact: true }).click()
    await browserExpect(page.locator(".q-tour-tip h2")).toHaveText(stops[0]?.label ?? "")
    await page.getByRole("button", { name: "Skip tour", exact: true }).click()
    await browserExpect(
      page.getByRole("button", { name: "Show me around", exact: true }),
    ).toBeVisible()
    expect(new URL(page.url()).searchParams.get("in")).toBe(example.client)
    expect(new URL(page.url()).searchParams.has("tour")).toBe(false)
    await browserExpect(
      page.getByText("Opening the QualityLayer App", { exact: true }),
    ).toHaveCount(0)
    await preservedReturn()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(errors).toEqual([])
    await record({ stage: "profile-complete" })
    await page.context().close()
  }
  try {
    await inPool(
      [
        ...(legacyRevision ? [legacyWalk] : []),
        ...examples.map((example) => () => runExample(example)),
      ],
      WALKS_AT_ONCE,
    )
    expect(TOUR_STOPS).toHaveLength(17)
    expect(Object.fromEntries(identityReads)).toEqual(expectedIdentityReads)
    expect(unexpected).toEqual([])
  } finally {
    await record({ stage: "fixture-cleanup" })
    await cleanup()
  }
}

// Every test owns its server/browser. Both run in about 50 s; a macOS CI runner at half speed was
// still walking the tour normally (stop 10 of 15) when 90 s ended it, so the budget is twice that.
tourTest(
  "current real App tour preserves the desktop walkthrough, revision, input and return states",
  async () => {
    // The tour reads no identity.
    await runTourMatrix(DESKTOP_EXAMPLES, true, {})
  },
  180_000,
)

tourTest(
  "current real App tour preserves compact controls, both lengths and tier-aware return states",
  async () => {
    await runTourMatrix(COMPACT_EXAMPLES, false, {})
  },
  180_000,
)
