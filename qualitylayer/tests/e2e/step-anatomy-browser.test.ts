import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { builtUiAssetPath } from "../helpers/built-assets.ts"
import { findChrome } from "../helpers/chrome.ts"
import { chromium } from "../helpers/chromium.ts"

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
  if (errors.length) throw new AggregateError(errors, "Step anatomy fixture cleanup failed")
}
afterEach(cleanup)
test("all three actual App steps keep common headings before person-only attention, in both themes and reading widths", async () => {
  const testStarted = performance.now()
  const executablePath = findChrome()
  if (!executablePath) throw new Error("The isolated test browser is required")
  const temporary = await mkdtemp(join(tmpdir(), "ql-step-anatomy-"))
  roots.push(temporary)
  const built = await Bun.build({
    entrypoints: [resolve(import.meta.dir, "../fixtures/browser/step-anatomy.tsx")],
    outdir: temporary,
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
  if (!built.success) throw new AggregateError(built.logs, "Step anatomy browser fixture failed")
  const script = await Bun.file(join(temporary, "step-anatomy.js")).text()
  const bundle = {
    mode: "production",
    minify: true,
    format: "esm",
    jsBytes: Buffer.byteLength(script),
    jsSha256: new Bun.CryptoHasher("sha256").update(script).digest("hex"),
    assets: built.outputs.map((asset) => ({
      path: asset.path.split(/[\\/]/).at(-1),
      bytes: asset.size,
    })),
    productionReact: script.includes("Minified React error #"),
    developmentReact: script.includes("You are calling ReactDOMClient.createRoot() on a container"),
  }
  console.log(JSON.stringify({ fixture: "step-anatomy", event: "fixture-build", ...bundle }))
  if (!bundle.productionReact || bundle.developmentReact)
    throw new Error("Step anatomy must render the shipped production React build")
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === "/fragments.js")
        return new Response(Bun.file(builtUiAssetPath("fragments.js.bundle")), {
          headers: { "content-type": "text/javascript" },
        })
      if (path === "/fixture.js") return new Response(Bun.file(join(temporary, "step-anatomy.js")))
      if (path === "/fixture.css")
        return new Response(Bun.file(join(temporary, "step-anatomy.css")), {
          headers: { "content-type": "text/css" },
        })
      if (path === "/app.css")
        return new Response(Bun.file(builtUiAssetPath("app.css.bundle")), {
          headers: { "content-type": "text/css" },
        })
      return new Response(
        '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/fixture.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
        { headers: { "content-type": "text/html; charset=utf-8" } },
      )
    },
  })
  resources.push(async () => {
    await server.stop(true)
  })
  const browser = await chromium.launch({ executablePath, headless: true })
  resources.push(() => browser.close())
  const evidence = process.env.QUALITYLAYER_STEP_ANATOMY_EVIDENCE
  const faults: string[] = []
  const measurements: unknown[] = []
  const timings: Record<string, unknown>[] = []
  const timing = async (entry: Record<string, unknown>) => {
    if (timings.length >= 640) throw new Error("Step anatomy diagnostics exceeded their case bound")
    const row = { ...entry, elapsedMs: Math.round(performance.now() - testStarted) }
    timings.push(row)
    console.log(JSON.stringify({ fixture: "step-anatomy", ...row }))
    if (evidence)
      await writeFile(
        join(evidence, "timings.json"),
        JSON.stringify(
          { expectedCases: 27, bundle, events: timings, completed: measurements },
          null,
          2,
        ),
      )
  }
  let scene: Record<string, unknown> = {}
  const during = async <T>(stage: string, action: () => Promise<T>): Promise<T> => {
    const began = performance.now()
    await timing({ event: "stage-start", ...scene, stage })
    try {
      const result = await action()
      await timing({
        event: "stage-complete",
        ...scene,
        stage,
        durationMs: Math.round(performance.now() - began),
      })
      return result
    } catch (error) {
      await timing({
        event: "stage-error",
        ...scene,
        stage,
        durationMs: Math.round(performance.now() - began),
        error: String(error).slice(0, 512),
      })
      throw error
    }
  }

  // A missing Plan has a quiet draft state; a written Plan exposes its complete document in Reader.
  const cases = [
    ["plan", "plan-work"],
    ["plan", "plan-approve"],
    ["implement", "impl-start"],
    ["implement", "now"],
    ["verify", "verify-checking"],
    ["verify", "verify"],
  ] as const
  console.log(
    JSON.stringify({
      fixture: "step-anatomy",
      event: "case-inventory",
      widths: [1440, 1024],
      themes: ["light", "dark"],
      cases,
      manual: [
        ["implement", "impl-need", "dark", 1024],
        ["plan", "plan-q", "dark", 1024],
        ["plan", "plan-approve", "dark", 1024],
      ],
      expectedCases: 27,
      deadlineMs: 90_000,
    }),
  )
  try {
    if (evidence) await mkdir(evidence, { recursive: true })
    let manualNeedChecked = false
    let askedChecked = 0
    // The four widths and themes each have a context and page of their own in the one browser, and
    // run side by side.
    await Promise.all(
      [1440, 1024].flatMap((width) =>
        (["light", "dark"] as const).map(async (theme) => {
          const groupStarted = performance.now()
          const context = await browser.newContext({ viewport: { width, height: 900 } })
          try {
            await context.addInitScript(() => {
              if (window !== window.top || !["http:", "https:"].includes(location.protocol)) return
              localStorage.clear()
              sessionStorage.clear()
            })
            const page = await context.newPage()
            page.on("pageerror", (error) => faults.push(error.message))
            await timing({
              event: "context-ready",
              width,
              theme,
              durationMs: Math.round(performance.now() - groupStarted),
            })
            const sizes: number[] = []
            for (const [step, moment] of cases) {
              const caseStarted = performance.now()
              scene = { step, moment, theme, width }
              await timing({ event: "case-start", step, moment, theme, width })
              await during("clear-cookies", () => context.clearCookies())
              const navigationStarted = performance.now()
              await during("navigate", () =>
                page.goto(`${server.url}?step=${step}&moment=${moment}&theme=${theme}`, {
                  waitUntil: "domcontentloaded",
                }),
              )
              const navigationMs = Math.round(performance.now() - navigationStarted)
              if (moment === "impl-start") {
                const quiet = page.getByTestId("step-quiet")
                const heading = quiet.getByRole("heading", {
                  name: "Implementation hasn’t started",
                  exact: true,
                })
                await during("quiet-implement-ready", () => heading.waitFor({ timeout: 45_000 }))
                const headingText = await heading.textContent()
                expect(await page.getByTestId("step-gist").count()).toBe(0)
                const startBuild = quiet.getByRole("button", {
                  name: "Start the build",
                  exact: true,
                })
                expect(await startBuild.isEnabled()).toBe(true)
                expect(
                  await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
                ).toBe(true)
                if (evidence)
                  await page.screenshot({
                    path: join(evidence, `implement-start-${theme}-${width}.png`),
                  })
                await during("open-start-build-dialog", () => startBuild.click())
                await during("build-dialog-ready", () =>
                  page
                    .getByRole("dialog", { name: "Start the build" })
                    .getByTestId("implement-start")
                    .waitFor({ timeout: 45_000 }),
                )
                measurements.push({
                  step,
                  moment,
                  theme,
                  width,
                  navigationMs,
                  heading: headingText,
                })
                await timing({
                  event: "case-complete",
                  step,
                  moment,
                  theme,
                  width,
                  navigationMs,
                  durationMs: Math.round(performance.now() - caseStarted),
                })
                continue
              }
              const gist = page.getByTestId("step-gist")
              try {
                await during("heading-ready", () => gist.locator("h1").waitFor({ timeout: 45_000 }))
              } catch {
                throw new Error(
                  `${step}/${moment}/${theme}/${width} heading missing: ${JSON.stringify({ faults, body: (await page.locator("body").innerText()).slice(0, 1600) })}`,
                )
              }
              const state = await during("inspect-frame", () =>
                page.getByTestId("step-page").evaluate((frame) => ({
                  contentWidth: frame.getBoundingClientRect().width,
                  heading: frame.querySelector("h1")?.textContent,
                  font: Number.parseFloat(
                    getComputedStyle(frame.querySelector("h1") as Element).fontSize,
                  ),
                })),
              )
              expect(state.heading?.trim()).toBeTruthy()
              expect(state.contentWidth).toBeLessThan(width)
              expect(await page.getByTestId("look-here").count()).toBe(0)
              sizes.push(state.font)
              await during("scroll-gist", () => gist.scrollIntoViewIfNeeded())
              expect(
                await during("overflow", () =>
                  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
                ),
              ).toBe(true)
              if (evidence)
                await page.screenshot({ path: join(evidence, `${step}-${theme}-${width}.png`) })
              measurements.push({ step, theme, width, navigationMs, ...state })
              await timing({
                event: "case-complete",
                step,
                moment,
                theme,
                width,
                navigationMs,
                durationMs: Math.round(performance.now() - caseStarted),
              })
            }
            expect(new Set(sizes).size).toBe(1)
            if (width === 1024 && theme === "dark") {
              const caseStarted = performance.now()
              scene = { step: "implement", moment: "impl-need", theme, width }
              await timing({
                event: "case-start",
                step: "implement",
                moment: "impl-need",
                theme,
                width,
              })
              await during("clear-cookies", () => context.clearCookies())
              await during("navigate", () =>
                page.goto(`${server.url}?step=implement&moment=impl-need&theme=dark`, {
                  waitUntil: "domcontentloaded",
                }),
              )
              await during("need-ready", () => page.getByTestId("stage-list").waitFor())
              expect(await page.getByTestId("look-line").count()).toBe(0)
              expect(await page.getByTestId("look-here").count()).toBe(0)
              await during("scroll-gist", () =>
                page.getByTestId("step-gist").scrollIntoViewIfNeeded(),
              )
              if (evidence)
                await page.screenshot({
                  path: join(evidence, "implement-manual-need-dark-1024.png"),
                })
              manualNeedChecked = true
              await timing({
                event: "case-complete",
                step: "implement",
                moment: "impl-need",
                theme,
                width,
                durationMs: Math.round(performance.now() - caseStarted),
              })
              for (const [asking, moment, shows] of [
                ["plan", "plan-q", "step-quiet"],
                ["plan", "plan-approve", "stop-page"],
              ] as const) {
                const askedStarted = performance.now()
                scene = { step: asking, moment, theme, width }
                await timing({ event: "case-start", step: asking, moment, theme, width })
                await during("clear-cookies", () => context.clearCookies())
                await during("navigate", () =>
                  page.goto(`${server.url}?step=${asking}&moment=${moment}&theme=dark`, {
                    waitUntil: "domcontentloaded",
                  }),
                )
                await during("page-ready", () =>
                  page.getByTestId(shows).waitFor({ timeout: 45_000 }),
                )
                expect((await page.locator("main h1").first().innerText()).trim()).toBeTruthy()
                await timing({
                  event: "case-complete",
                  step: asking,
                  moment,
                  theme,
                  width,
                  durationMs: Math.round(performance.now() - askedStarted),
                })
                askedChecked += 1
              }
            }
          } finally {
            await context.close()
          }
        }),
      ),
    )
    expect(measurements).toHaveLength(cases.length * 2 * 2)
    expect(manualNeedChecked).toBe(true)
    expect(askedChecked).toBe(2)
    expect(faults).toEqual([])
    if (evidence)
      await writeFile(join(evidence, "results.json"), JSON.stringify(measurements, null, 2))
  } finally {
    await cleanup()
  }
  // The browser cases share one launch; macOS CI can take longer to render them.
})
