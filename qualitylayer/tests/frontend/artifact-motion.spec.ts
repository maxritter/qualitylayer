import { spawnSync } from "node:child_process"
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import { expect, test } from "@playwright/test"
import { TASK_ARTIFACTS } from "../../src/core/artifact/format.ts"
import { chooseDevice, chooseTheme, fitWidth, zoomIn } from "../helpers/artifactView.ts"
import { builtAppBinary, withBuiltAppProcess } from "../helpers/built-app-process.ts"

const root = new URL("../..", import.meta.url).pathname
const motion = `<!doctype html><html lang="en"><head><title>Motion state</title><meta name="description" content="Local motion state fixture"><style>
body{margin:0;font:16px/1.5 system-ui;color:rgb(23,23,23);background:white}button,input{min-height:44px}#viewport{position:relative;height:600px;overflow:auto}section{min-height:600px;padding:24px;box-sizing:border-box}@media(prefers-color-scheme:dark){body{color:rgb(237,237,237);background:black}}@media(prefers-reduced-motion:reduce){#typed{animation:none}}
</style></head><body><div id="viewport"><section id="start" data-screen-label="Start"><h1>Motion state</h1><label>Draft <input aria-label="Draft"></label><button id="scene">Select Plan</button><button id="replay">Replay typing</button><button id="reset">Reset</button><output id="selected">Discuss</output><output id="position">0</output><p id="typed">/ql add usage-based billing</p><a href="#plan">Plan chapter</a></section><section id="plan" data-screen-label="Plan"><h2>Plan</h2><p>Illustrative local playback</p></section></div><script>
const selected=document.querySelector('#selected'),position=document.querySelector('#position'),typed=document.querySelector('#typed');let timer;
document.querySelector('#scene').onclick=()=>{selected.textContent='Plan';position.textContent='42'};
document.querySelector('#replay').onclick=()=>{clearTimeout(timer);typed.textContent='';let i=0;const text='/ql add usage-based billing';const tick=()=>{typed.textContent=text.slice(0,++i);if(i<text.length)timer=setTimeout(tick,20)};if(matchMedia('(prefers-reduced-motion:reduce)').matches)typed.textContent=text;else tick()};
document.querySelector('#reset').onclick=()=>{selected.textContent='Discuss';position.textContent='0';document.querySelector('input').value=''};
document.querySelector('a').onclick=e=>{e.preventDefault();document.querySelector('#plan').scrollIntoView()};
</script></body></html>`

test("View theme preserves scene, draft and playback; replay and inner scroll stay local", async ({
  page,
}, info) => {
  test.setTimeout(180_000)
  const binary = builtAppBinary(root)
  const made = spawnSync("bun", [join(root, "tests/helpers/artifactAppFixture.ts")], {
    cwd: root,
    encoding: "utf8",
    timeout: 120_000,
  })
  if (made.status !== 0) throw new Error(made.stderr || made.stdout)
  const fixture = JSON.parse(made.stdout.trim().split("\n").at(-1) ?? "") as {
    root: string
    repo: string
    home: string
    env: Record<string, string>
    id: string
  }
  const source = join(fixture.root, "motion.html")
  writeFileSync(source, motion)
  const put = spawnSync(
    binary,
    ["artifact", "push", "motion", "--from", source, "--if-match", "0"],
    {
      cwd: fixture.repo,
      env: fixture.env,
      encoding: "utf8",
      timeout: 30_000,
    },
  )
  if (put.status !== 0) throw new Error(put.stderr || put.stdout)
  const artifacts = join(fixture.repo, "docs/plans", fixture.id.split("~")[1] ?? "", TASK_ARTIFACTS)
  const identity = join(artifacts, "../01-plan.md")
  const baseCommit = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: fixture.repo,
    env: fixture.env,
    encoding: "utf8",
    timeout: 5000,
  })
  if (baseCommit.status !== 0) throw new Error(baseCommit.stderr)
  writeFileSync(
    identity,
    readFileSync(identity, "utf8").replace(
      /^branch:.*$/m,
      (line) => `${line}\nbase: ${baseCommit.stdout.trim()}`,
    ),
  )
  const tour = join(artifacts, "motion-tour")
  mkdirSync(join(tour, "assets"), { recursive: true })
  copyFileSync(join(root, "artifacts/site/motion-tour.html"), join(tour, "index.html"))
  const assets = ["geist-latin.woff2", "geist-mono-latin.woff2"]
  for (const scene of ["discuss", "plan", "implement", "review"])
    for (const size of ["", "-phone"])
      for (const theme of ["light", "dark"]) assets.push(`${scene}${size}-${theme}.webp`)
  // The tour still names the old Discuss and Review scenes; the site now ships Plan, Implement and
  // Verify, so a scene image that is gone is skipped and its <img> stays empty.
  for (const asset of assets) {
    const from = join(
      root,
      "../docs/site/public",
      asset.endsWith("woff2") ? "fonts" : "product",
      asset,
    )
    if (existsSync(from)) copyFileSync(from, join(tour, "assets", asset))
  }
  cpSync(join(root, "tests/fixtures/website-preview"), join(artifacts, "website-model"), {
    recursive: true,
  })
  const port = await new Promise<number>((resolve) => {
    const probe = createServer()
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address()
      if (!address || typeof address === "string") throw new Error("No fixture port")
      probe.close(() => resolve(address.port))
    })
  })
  let stop: (() => Promise<void>) | undefined
  try {
    await withBuiltAppProcess(
      binary,
      ["serve", "--port", String(port)],
      fixture,
      async (server, cleanup) => {
        stop = cleanup
        let token = ""
        await expect
          .poll(() => {
            try {
              const lock = JSON.parse(
                readFileSync(join(fixture.home, ".qualitylayer/cockpit.lock"), "utf8"),
              )
              if (lock.pid === server.pid) token = lock.token
            } catch {}
            return token !== ""
          })
          .toBe(true)
        const base = `http://127.0.0.1:${port}`
        const errors: string[] = []
        const external: string[] = []
        page.on("pageerror", (error) => errors.push(error.message))
        await page.route("**/*", (route) => {
          if (new URL(route.request().url()).origin === base) return route.continue()
          external.push(route.request().url())
          return route.abort()
        })
        const response = await fetch(`${base}/api/pair`, {
          method: "POST",
          headers: {
            origin: base,
            "x-qualitylayer-token": token,
            "content-type": "application/json",
          },
          body: "{}",
        })
        const { code } = (await response.json()) as { code: string }
        await page.goto(`${base}/pair/${code}`)
        await page.goto(
          `${base}/?in=app#/task/${encodeURIComponent(fixture.id)}/${encodeURIComponent("artifacts/motion.html")}`,
        )
        const frame = page.frameLocator('iframe[data-testid="artifact-page-frame"]')
        await expect(frame.getByRole("heading", { name: "Motion state" })).toBeVisible()
        await frame.getByRole("textbox", { name: "Draft" }).fill("Retain my draft")
        await frame
          .getByRole("button", { name: "Select Plan" })
          .evaluate((el: HTMLButtonElement) => el.click())
        const srcdoc = await page.getByTestId("artifact-page-frame").getAttribute("srcdoc")
        for (const theme of ["Dark", "Light"]) {
          await chooseTheme(page, theme as "Dark" | "Light")
          await expect(frame.locator("html")).toHaveAttribute("data-theme", theme.toLowerCase())
          await expect(frame.locator("#selected")).toHaveText("Plan")
          await expect(frame.locator("#position")).toHaveText("42")
          await expect(frame.getByRole("textbox", { name: "Draft" })).toHaveValue("Retain my draft")
          expect(await page.getByTestId("artifact-page-frame").getAttribute("srcdoc")).toBe(srcdoc)
          await expect(frame.locator("body")).toHaveCSS(
            "color",
            theme === "Dark" ? "rgb(237, 237, 237)" : "rgb(23, 23, 23)",
          )
        }
        await page.getByTestId("artifact-edit").click()
        await page.getByTestId("edit-done").click()
        await expect(page.getByTestId("artifact-edit")).toBeVisible()
        await zoomIn(page)
        await expect(frame.locator("#selected")).toHaveText("Plan")
        await expect(frame.getByRole("textbox", { name: "Draft" })).toHaveValue("Retain my draft")
        expect(await page.getByTestId("artifact-page-frame").getAttribute("srcdoc")).toBe(srcdoc)
        await frame
          .getByRole("button", { name: "Replay typing" })
          .evaluate((el: HTMLButtonElement) => el.click())
        await expect(frame.locator("#typed")).toHaveText("/ql add usage-based billing")
        await frame
          .getByRole("link", { name: "Plan chapter" })
          .evaluate((el: HTMLAnchorElement) => el.click())
        await expect
          .poll(() => frame.locator("#viewport").evaluate((el) => el.scrollTop))
          .toBeGreaterThan(500)
        await page.emulateMedia({ reducedMotion: "reduce" })
        await frame
          .getByRole("button", { name: "Replay typing" })
          .evaluate((el: HTMLButtonElement) => el.click())
        await expect(frame.locator("#typed")).toHaveText("/ql add usage-based billing")
        await frame
          .getByRole("button", { name: "Reset", exact: true })
          .evaluate((el: HTMLButtonElement) => el.click())
        await expect(frame.locator("#selected")).toHaveText("Discuss")
        await expect(frame.getByRole("textbox", { name: "Draft" })).toHaveValue("")
        await expect(page.getByTestId("artifact-page-frame")).toHaveAttribute(
          "sandbox",
          "allow-scripts",
        )
        await page.goto(
          `${base}/?in=app#/task/${encodeURIComponent(fixture.id)}/${encodeURIComponent("artifacts/motion-tour/index.html")}`,
        )
        await page.emulateMedia({ reducedMotion: "no-preference" })
        const viewport = frame.locator("[data-motion-viewport]")
        await expect(viewport).toBeVisible()
        const phone = info.project.name.startsWith("phone")
        if (phone) {
          await chooseDevice(page, "Phone")
        }
        await fitWidth(page)
        await expect(frame.locator(".prompt")).toHaveCount(0)
        const plan = frame.locator('a[href="#plan"]').first()
        await plan.focus()
        await expect(plan).toBeFocused()
        await page.keyboard.press("Enter")
        await expect(plan).toHaveAttribute("aria-current", /step|true|page/)
        const scroll = await viewport.evaluate((el) => el.scrollTop)
        expect(scroll).toBeGreaterThan(0)
        const height = await page
          .getByTestId("artifact-page-frame")
          .evaluate((el) => (el as HTMLIFrameElement).offsetHeight)
        const planPicture = frame.locator("#plan img:visible, #motion-tour .stage img:visible")
        await expect(planPicture).toHaveCount(1)
        for (const theme of ["Dark", "Light"]) {
          await chooseTheme(page, theme as "Dark" | "Light")
          await expect(frame.locator("html")).toHaveAttribute("data-theme", theme.toLowerCase())
          await expect(plan).toHaveAttribute("aria-current", /step|true|page/)
          const photo = readFileSync(
            join(tour, `assets/plan${phone ? "-phone" : ""}-${theme.toLowerCase()}.webp`),
          )
          const expectedPhoto = `data:image/webp;base64,${photo.toString("base64")}`
          await expect
            .poll(
              async () =>
                (await planPicture.evaluate((el: HTMLImageElement) => el.currentSrc)) ===
                expectedPhoto,
              { message: `Plan picture follows host ${theme} theme` },
            )
            .toBe(true)
          expect(await viewport.evaluate((el) => el.scrollTop)).toBe(scroll)
          expect(
            await page
              .getByTestId("artifact-page-frame")
              .evaluate((el) => (el as HTMLIFrameElement).offsetHeight),
          ).toBe(height)
        }
        await page.emulateMedia({ reducedMotion: "reduce" })
        await expect(planPicture).toBeVisible()
        await expect(planPicture).toHaveCSS("transform", "none")
        if (info.project.name === "desktop-light") {
          for (const width of [1360, 760]) {
            await page.setViewportSize({ width, height: 1000 })
            await expect(page.getByTestId("artifact-page-frame")).toBeVisible()
            await page.screenshot({
              path: join(
                root,
                `../docs/plans/2026-10-14-agent-native-pattern-adoption/evidence/slice-15-${width}.png`,
              ),
            })
          }
        }
        for (const [local, title] of [
          ["index", "QualityLayer Website"],
          ["download", "QualityLayer Download"],
        ]) {
          await page.goto(
            `${base}/?in=app#/task/${encodeURIComponent(fixture.id)}/${encodeURIComponent(`artifacts/website-model/${local}.html`)}`,
          )
          await expect.poll(() => frame.locator("title").textContent()).toBe(title)
          await expect(frame.locator("#local-root")).not.toBeEmpty()
          // A prior page or an early layout report can leave the host frame taller than this page.
          await page.getByTestId("artifact-page-frame").evaluate((el) => {
            el.style.height = "20000px"
          })
          await expect
            .poll(() => frame.locator("body").evaluate((el) => el.scrollHeight), {
              message: `${local} has a bounded embedded document`,
            })
            .toBeLessThanOrEqual(1000)
          if (local === "index" && !phone) {
            const rail = frame
              .locator(".ed-scroll.numbered .ed-rail")
              .filter({ visible: true })
              .first()
            await rail.getByRole("button", { name: "Plan", exact: true }).focus()
            await page.keyboard.press("Enter")
            await expect(rail).toHaveAttribute("data-done", "2")
            await expect
              .poll(() => frame.locator("[data-local-viewport]").evaluate((el) => el.scrollTop))
              .toBeGreaterThan(0)
          }
          expect(
            await frame
              .locator("img")
              .evaluateAll(
                (images) =>
                  images.filter(
                    (image) =>
                      (image as HTMLImageElement).complete &&
                      (image as HTMLImageElement).naturalWidth === 0,
                  ).length,
              ),
          ).toBe(0)
        }
        expect(errors).toEqual([])
        expect(external).toEqual([])
        await info.attach("motion-viewer", {
          body: await page.screenshot(),
          contentType: "image/png",
        })
      },
    )
  } finally {
    await stop?.()
  }
})
