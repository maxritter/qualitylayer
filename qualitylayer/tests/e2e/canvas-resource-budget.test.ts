import { expect, test } from "bun:test"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import type { CanvasDocument } from "../../src/core/artifact/canvas-types.ts"
import { showVariations } from "../helpers/artifactView.ts"
import { findChrome, pairedUrl } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { webExpect } from "../helpers/webExpect.ts"

const chrome = findChrome()
const file = "artifacts/booking.html"
const scene = ".av-stage .av-scene"
const design = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Booking</title><style>body{margin:0;padding:40px;font:18px/1.5 system-ui;background:#f4f8fc;color:#163852}main{padding:30px;background:white;border:1px solid #cad7e4}button,input{font:inherit;padding:8px}article{min-height:330px}</style></head><body><main id="booking" data-screen-label="Booking"><h1>Book an appointment</h1><label>Patient <input type="text"></label><article data-ql-state="Choose"><h2>Choose a time</h2><p>Thursday, 17 December</p><button>Pick 15:20</button></article><article data-ql-state="Confirmed"><h2>Booking confirmed</h2><p>Thursday, 17 December at 15:20</p></article></main></body></html>`

function milliseconds(start: number) {
  return Math.round(performance.now() - start)
}

function percentile(values: number[], fraction: number) {
  return [...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1]
}

async function enter(view: Page, selector: string) {
  for (let attempt = 0; attempt < 75; attempt++) {
    if (await view.locator('[data-testid="tour"] button.skip').isVisible())
      await view.locator('[data-testid="tour"] button.skip').click()
    if (await view.locator('[data-testid="blocked"] .foot button').isVisible())
      await view.locator('[data-testid="blocked"] .foot button').click()
    if (await view.locator(selector).first().isVisible()) return
    await view.waitForTimeout(100)
  }
  throw new Error("The requested App view did not open")
}

async function seedCanvas(cockpit: Cockpit, id: string) {
  const path = `/api/tasks/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(file)}/canvas`
  let doc = (await cockpit.json(path)) as unknown as CanvasDocument
  for (let frame = 1; frame < 24; frame++) {
    const next = await cockpit.json(path, {
      method: "POST",
      body: JSON.stringify({
        kind: "place",
        expected: doc.revision,
        sourceRevision: doc.sourceRevision,
        from: "main",
        section: `section-${frame}`,
      }),
    })
    expect(next.ok, String(next.error && JSON.stringify(next.error))).toBe(true)
    doc = next as unknown as CanvasDocument
  }
  expect(doc.frames.length).toBe(24)
}

async function installTiming(view: Page) {
  await view.evaluate(() => {
    const tab = window as Window & { canvasMeasurements?: { kind: string; ms: number }[] }
    const results: { kind: string; ms: number }[] = []
    tab.canvasMeasurements = results
    function paint(kind: string, start: number) {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          results.push({ kind, ms: Math.round(performance.now() - start) })
        }),
      )
    }
    document.addEventListener(
      "click",
      (event) => {
        if (!(event.target instanceof Element) || !event.target.closest(".av-grip")) return
        paint("selection", event.timeStamp)
      },
      { capture: true },
    )
    document.addEventListener(
      "pointermove",
      (event) => {
        if (event.buttons !== 1 || !(event.target instanceof Element)) return
        const stage = event.target.closest(".av-stage")
        if (!stage) return
        stage.addEventListener("scroll", () => paint("pan", event.timeStamp), { once: true })
      },
      { capture: true, passive: true },
    )
  })
}

async function timingResults(view: Page, kind: string, count: number) {
  await view.waitForFunction(
    ([kind, count]) => {
      const tab = window as Window & { canvasMeasurements?: { kind: string; ms: number }[] }
      return (tab.canvasMeasurements?.filter((item) => item.kind === kind).length ?? 0) >= count
    },
    [kind, count] as const,
  )
  return view.evaluate((kind) => {
    const tab = window as Window & { canvasMeasurements?: { kind: string; ms: number }[] }
    return tab.canvasMeasurements?.filter((item) => item.kind === kind).map((item) => item.ms) ?? []
  }, kind)
}

async function guestCounts(view: Page) {
  return view.evaluate(() => ({
    all: document.querySelectorAll("iframe").length,
    scripted: [...document.querySelectorAll("iframe")].filter((frame) =>
      frame.sandbox.contains("allow-scripts"),
    ).length,
    canvas: document.querySelectorAll(".av-work iframe").length,
    plan: document.querySelectorAll("[data-testid=artifact-preview] iframe").length,
  }))
}

test.skipIf(!chrome)(
  "A11 measures the real App with 24 linked frames, keyboard rails and an idle Plan document",
  async () => {
    const repo = await tmpRepo()
    let cockpit: Awaited<ReturnType<typeof startCockpit>> | undefined
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    try {
      const made = await repo.run(["task", "start", "Canvas and Plan resource budget"])
      expect(made.code, JSON.stringify(made.json)).toBe(0)
      const folder = await seedPlanWithArtifact(repo, String(made.json.task))
      await Bun.write(join(folder, file), design)
      const planFile = join(folder, "01-plan.md")
      const originalPlan = await Bun.file(planFile).text()
      const planTargets = Array.from(
        { length: 24 },
        (_, i) =>
          `<!-- ql:artifact artifacts/booking.html#section-${i + 1} -->\n<!-- /ql:artifact -->`,
      ).join("\n\n")
      await Bun.write(
        planFile,
        originalPlan.replace(
          "<!-- ql:artifact builder-editor -->\n<!-- /ql:artifact -->",
          planTargets,
        ),
      )
      const planSources = Array.from(
        { length: 24 },
        (_, i) =>
          `<section id="section-${i + 1}" data-screen-label="Booking step ${i + 1}"><h2>Review booking step ${i + 1}</h2><p>Check that the appointment details remain visible.</p></section>`,
      ).join("\n")
      await Bun.write(join(folder, file), design.replace("</main>", `</main>${planSources}`))
      expect((await repo.run(["gate", "open", "plan"])).json.ok).toBe(true)
      cockpit = await startCockpit(repo)
      const id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id
      if (!id) throw new Error("The fixture task is missing")
      await seedCanvas(cockpit, id)
      browser = await chromium.launch({ executablePath: chrome as string, headless: true })
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        colorScheme: "light",
      })
      const view = await context.newPage()
      view.setDefaultTimeout(45_000)
      const errors: string[] = []
      view.on("pageerror", (error) => errors.push(error.message))
      let captures = 0
      let peakCaptureRequests = 0
      const isCapture = (request: { url(): string }) =>
        new URL(request.url()).pathname.endsWith("/canvas-picture")
      view.on("request", (request) => {
        if (isCapture(request)) peakCaptureRequests = Math.max(peakCaptureRequests, ++captures)
      })
      const settleCapture = (request: { url(): string }) => {
        if (isCapture(request)) captures--
      }
      view.on("requestfinished", settleCapture)
      view.on("requestfailed", settleCapture)
      if (process.env.QL_CANVAS_PROCESS_PROBE)
        await Bun.write(process.env.QL_CANVAS_PROCESS_PROBE, String(cockpit.pid))
      const cdp = await view.context().newCDPSession(view)
      await cdp.send("Performance.enable")
      const metrics = async () =>
        Object.fromEntries(
          (await cdp.send("Performance.getMetrics")).metrics
            .filter(({ name }) => ["Frames", "Nodes", "JSHeapUsedSize"].includes(name))
            .map(({ name, value }) => [name, value]),
        )
      const root = `/task/${encodeURIComponent(id)}`
      const paired = await pairedUrl(
        `${cockpit.base}/?token=${cockpit.token}&in=app#${root}/${encodeURIComponent(file)}`,
      )
      const link = (fragment: string) => `${cockpit?.base}/?in=app#${root}${fragment}`
      const start = performance.now()
      await view.goto(paired)
      await enter(view, '[data-testid="artifact-page"]')
      await view
        .frameLocator("iframe.dg-frame")
        .getByRole("heading", { name: "Book an appointment" })
        .waitFor()
      const artifactMs = milliseconds(start)
      const before = { guests: await guestCounts(view), metrics: await metrics() }
      const button = (name: string) => view.getByRole("button", { name, exact: true }).first()
      const shell = view.getByTestId("shell")
      const key = process.platform === "darwin" ? "Meta" : "Control"
      if ((await shell.getAttribute("data-nav")) === "open") {
        await view.keyboard.press(`${key}+b`)
        await webExpect(shell).toHaveAttribute("data-nav", "closed")
      }
      await view.keyboard.press(`${key}+b`)
      await webExpect(shell).toHaveAttribute("data-nav", "open")
      const rightRail = view.getByRole("complementary", {
        name: "Conversation, Terminal and Files",
      })
      if (await rightRail.isVisible()) {
        await view.keyboard.press(`${key}+j`)
        await webExpect(rightRail).toBeHidden()
      }
      await view.keyboard.press(`${key}+j`)
      await webExpect(rightRail).toBeVisible()
      const rails = { taskList: "opened with keyboard", artifactSidebar: "opened with keyboard" }
      const first = performance.now()
      await showVariations(view)
      await webExpect(view.locator(scene)).toHaveCount(24)
      await webExpect(shell).toHaveAttribute("data-nav", "open")
      await webExpect(rightRail).toBeVisible()
      await view
        .frameLocator(".av-live iframe")
        .getByRole("heading", { name: "Book an appointment" })
        .waitFor()
      const firstFrameMs = milliseconds(first)
      const during = { guests: await guestCounts(view), metrics: await metrics() }
      const grips = view.locator(`${scene} .av-grip`)
      async function selectFrame(index: number) {
        const grip = grips.nth(index)
        await grip.focus()
        await view.keyboard.press("Enter")
        await webExpect(grip.locator("..")).toHaveAttribute("data-selected", "true")
        await view
          .frameLocator(".av-live iframe")
          .getByRole("heading", {
            name: index ? `Review booking step ${index}` : "Book an appointment",
            exact: true,
          })
          .waitFor()
        if (index)
          await webExpect(view.locator(".av-live")).toHaveAttribute(
            "data-anchor",
            `section-${index}`,
          )
      }
      for (let i = 0; i < 4; i++) await selectFrame(i)
      await installTiming(view)
      const sampleCount = 40
      for (let i = 0; i < sampleCount; i++) await selectFrame(i % 4)
      const selection = await timingResults(view, "selection", sampleCount)
      await button("Zoom in").click()
      await button("Zoom in").click()
      const stage = view.locator(".av-stage")
      const room = await stage.evaluate((element) => {
        element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2
        const rect = element.getBoundingClientRect()
        const points = [6, 12, 18, 30].flatMap((inset) =>
          [40, 100, rect.width / 2].map((x) => ({ x: rect.x + x, y: rect.y + inset })),
        )
        const hit = points.find((point) => document.elementFromPoint(point.x, point.y) === element)
        return { width: element.clientWidth, extent: element.scrollWidth, hit }
      })
      expect(room.extent).toBeGreaterThan(room.width)
      if (!room.hit) throw new Error("The scroll area has no exposed panning surface")
      const { x, y } = room.hit
      for (let i = 0; i < sampleCount; i++) {
        const before = await stage.evaluate((element) => element.scrollLeft)
        await view.mouse.move(x, y)
        await view.mouse.down()
        await view.mouse.move(x + (i % 2 ? 30 : -30), y)
        await view.mouse.up()
        const after = await stage.evaluate((element) => element.scrollLeft)
        if (before === after)
          throw new Error(`The App did not pan at sample ${i + 1}; position stayed at ${after}`)
        await timingResults(view, "pan", i + 1)
      }
      const pan = await timingResults(view, "pan", sampleCount)

      await view.getByRole("radio", { name: "Page", exact: true }).click()
      await webExpect(view.locator(".av-work")).toHaveCount(0)
      const closed = { guests: await guestCounts(view), metrics: await metrics() }
      const planStarted = performance.now()
      await view.goto(link("/01-plan.md"))
      // The document draws a screen only once it is near the view.
      const screens = view.getByTestId("stop-document").getByTestId("artifact-preview")
      await webExpect(screens).toHaveCount(24)
      const resolved = (at: number) =>
        webExpect(screens.nth(at)).toHaveAttribute("data-focus-resolved", "true", {
          timeout: 45_000,
        })
      await screens.first().scrollIntoViewIfNeeded()
      await resolved(0)
      const planMs = milliseconds(planStarted)
      await webExpect(screens.last()).toHaveAttribute("data-focus-resolved", "false")
      await screens.last().scrollIntoViewIfNeeded()
      await resolved(23)
      // A screen near the view shows its live page until its picture is drawn, and keeps it on a
      // computer too slow to draw one. No other screen runs anything.
      const strays = () =>
        screens.evaluateAll(
          (all) =>
            all.filter((screen) => {
              if (!screen.querySelector("iframe")) return false
              const { top, bottom } = screen.getBoundingClientRect()
              const far = bottom < -innerHeight || top > 2 * innerHeight
              return far || screen.querySelector(".shot img") !== null
            }).length,
        )
      await webExpect.poll(strays).toBe(0)
      const plan = { guests: await guestCounts(view), metrics: await metrics() }
      const stats = {
        artifactMs,
        firstFrameMs,
        planMs,
        before,
        during,
        closed,
        plan,
        rails,
        peakCaptureRequests,
        selection: { samples: selection, p95: percentile(selection, 0.95) },
        pan: { samples: pan, p95: percentile(pan, 0.95) },
        errors,
      }
      const out = process.env.QL_CANVAS_RESOURCE_RECEIPT
      if (out) await Bun.write(out, JSON.stringify(stats, null, 2))
      console.log(JSON.stringify(stats))
      expect(during.guests.scripted).toBe(1)
      expect(during.guests.canvas).toBe(1)
      expect(closed.guests.canvas).toBe(0)
      expect(plan.guests.canvas).toBe(0)
      expect(plan.guests.all).toBe(plan.guests.plan)
      expect(errors).toEqual([])
    } finally {
      await browser?.close()
      await cockpit?.stop()
      repo.cleanup()
    }
  },
)
