import { expect, test } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import { join } from "node:path"
import { artifactMenu } from "../helpers/artifactMenu.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const chrome = findChrome()
const skip = chrome === null && process.env.QUALITYLAYER_REQUIRE_RENDER !== "1"
// Every case builds a repository, task and App of its own (the cases copy, rename, delete and edit
// the same artifacts, so they cannot share one) and ends them itself, so they run side by side.
// `cockpit`, `caseId()` and `caseDir()` stand for the ones of the case that is running.
type Own = { repo: TmpRepo; cockpit: Cockpit; id: string; dir: string }
const running = new AsyncLocalStorage<Own>()
const cockpit = new Proxy({} as Cockpit, {
  get: (_, key) => Reflect.get((running.getStore() as Own).cockpit, key),
})
const caseId = () => (running.getStore() as Own).id
const caseDir = () => (running.getStore() as Own).dir
const inItsOwnFixture = (body: () => Promise<unknown>) => async () => {
  const fixture = await buildFixture()
  try {
    await running.run(fixture, body)
  } finally {
    await fixture.cockpit.kill()
    fixture.repo.cleanup()
  }
}
const caseTest = Object.assign(
  (name: string, body: () => Promise<unknown>) => test.concurrent(name, inItsOwnFixture(body)),
  {
    skipIf: (skipped: boolean) => (name: string, body: () => Promise<unknown>) =>
      test.concurrent.skipIf(skipped)(name, inItsOwnFixture(body)),
  },
)
/** Chooses one of the views in an artifact's details. */
const SHOW = (view: "Source" | "History") =>
  `[...document.querySelectorAll("[data-testid=artifact-manager] [role=radio]")].find((each) => each.textContent === ${JSON.stringify(view)}).click()`
const board = (title: string) =>
  `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="Illustrative onboarding direction"><meta name="viewport" content="width=1280"><style>body{margin:0;padding:32px;font:16px/1.5 system-ui;background:white;color:#171717}h1{font-size:32px}button{padding:12px 18px;border:0;border-radius:8px;background:#2076c5;color:white}html[data-theme=dark] body{background:#171717;color:#ededed}</style></head><body><h1>${title}</h1><p>Plan your first change with your agent.</p><button onclick="this.textContent='Project selected'">Choose a project</button></body></html>`

async function buildFixture(): Promise<Own> {
  await ensureBuilt()
  const repo = await tmpRepo()
  repo.env.QUALITYLAYER_CHROME = chrome as string
  const made = await repo.run(["task", "start", "local artifact workspace"])
  const dir = await seedPlanWithArtifact(repo, String(made.json.task))
  await Bun.write(join(dir, "artifacts/welcome.html"), board("Welcome"))
  await Bun.write(join(dir, "artifacts/alternative.html"), board("A simpler first step"))
  const cockpit = await startCockpit(repo)
  const id = ((await cockpit.json("/api/tasks")).tasks as { id: string }[])[0]?.id ?? ""
  return { repo, cockpit, id, dir }
}

caseTest.skipIf(skip)(
  "native artifact controls compare/search, preserve return navigation, duplicate, rename and delete",
  async () => {
    const browser = await launchChrome(chrome as string, { window: { width: 1440, height: 900 } })
    try {
      const page = await browser.open(
        `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(caseId())}/${encodeURIComponent("artifacts/welcome.html")}`,
      )
      await page.waitFor("document.querySelector('[data-testid=artifact-page]')")
      await artifactMenu(page, "Compare artboards")
      // The comparison draws a moment after the menu item is chosen; typing does not wait for its field.
      await page.waitFor("document.querySelector('.dc-tools input[type=\"search\"]')")
      await page.type('.dc-tools input[type="search"]', "A simpler", { replace: true })
      await page.waitFor("document.querySelectorAll('.dc-board').length===1")
      await page.click('[aria-label="Zoom canvas in"]')
      const firstZoom = await page.evaluate<number>(
        "Number(document.querySelector('[aria-label=\"Canvas zoom\"]').textContent.replace('%',''))",
      )
      await page.press("Enter")
      expect(
        await page.evaluate<number>(
          "Number(document.querySelector('[aria-label=\"Canvas zoom\"]').textContent.replace('%',''))",
        ),
      ).toBeGreaterThan(firstZoom)
      await page.click('[aria-label="Zoom canvas out"]')
      await page.click(".dg-zoom .pct")
      await page.type('.dc-tools input[type="search"]', "", { replace: true })
      await page.click(".dc-selection button")
      await page.waitFor("document.querySelectorAll('.dc-board').length===1")
      await page.click('[aria-label="Back to artifact"]')
      await page.waitFor("document.querySelector('[data-testid=artifact-workspace]')===null")
      await artifactMenu(page, "Source and history")
      await page.waitFor("document.querySelector('[data-testid=artifact-manager] input')")
      await page.type(
        '[data-testid=artifact-manager] input[placeholder="welcome-alternative"]',
        "gui-copy",
        { replace: true },
      )
      await page.click(".dm-actions button:first-child")
      await page.waitFor("location.hash.includes('gui-copy')")
      expect(await Bun.file(join(caseDir(), "artifacts/gui-copy.html")).exists()).toBe(true)
      await artifactMenu(page, "Source and history")
      await page.waitFor("document.querySelector('[data-testid=artifact-manager] input')")
      await page.type(
        '[data-testid=artifact-manager] input[placeholder="welcome-alternative"]',
        "gui-renamed",
        { replace: true },
      )
      await page.click(".dm-actions button:last-child")
      await page.waitFor("location.hash.includes('gui-renamed')")
      expect(await Bun.file(join(caseDir(), "artifacts/gui-copy.html")).exists()).toBe(false)
      await artifactMenu(page, "Source and history")
      await page.waitFor("document.querySelector('[data-testid=artifact-manager] input')")
      await page.click("[data-testid=artifact-manager] > .q-btn:last-child")
      await page.waitFor("document.querySelector('[aria-label=\"Delete this artifact\"]')")
      await page.click('[aria-label="Delete this artifact"] button:first-of-type')
      await page.waitFor("document.querySelector('[data-testid=artifact-manager]')===null")
      expect(await Bun.file(join(caseDir(), "artifacts/gui-renamed.html")).exists()).toBe(false)
      expect(
        page.errors,
        JSON.stringify({
          artifactRequests: page.requests.filter((url) => url.includes("/artifacts/")),
        }),
      ).toEqual([])
    } finally {
      await browser.close()
    }
  },
)

for (const width of [1440, 390])
  for (const theme of ["light", "dark"])
    caseTest.skipIf(skip)(
      `native App artifacts at ${width}px ${theme}: canvas, details, source edit and revision restoration`,
      async () => {
        const browser = await launchChrome(chrome as string, { window: { width, height: 900 } })
        try {
          const page = await browser.open(
            `${cockpit.base}/?token=${cockpit.token}&in=app#/task/${encodeURIComponent(caseId())}/${encodeURIComponent("artifacts/welcome.html")}`,
          )
          await page.waitFor("document.querySelector('[data-testid=artifact-page]')")
          await page.evaluate(
            `document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.classList.toggle('dark',${theme === "dark"})`,
          )
          const themed = `[data-testid=artifact-theme][aria-label^="${theme === "light" ? "Light" : "Dark"} page"]`
          if (
            !(await page.evaluate<boolean>(`!!document.querySelector(${JSON.stringify(themed)})`))
          )
            await page.click("[data-testid=artifact-theme]")
          await page.waitFor(`document.querySelector(${JSON.stringify(themed)})!==null`)
          await artifactMenu(page, "Compare artboards")
          await page.waitFor("document.querySelector('[data-testid=artifact-workspace]')")
          // The boards draw after the workspace frame does.
          await page.waitFor("document.querySelectorAll('.dc-board').length>=2")
          expect(
            await page.evaluate<number>("document.querySelectorAll('.dc-board').length"),
          ).toBeGreaterThanOrEqual(2)
          await page.click(".dg-zoom .pct")
          expect(
            await page.evaluate<number>("document.documentElement.scrollWidth-innerWidth"),
          ).toBeLessThanOrEqual(1)
          if (process.env.QUALITYLAYER_DOCS_SHOTS)
            await Bun.write(
              `${process.env.QUALITYLAYER_DOCS_SHOTS}/canvas-${width}-${theme}.png`,
              await page.screenshot(),
            )
          await page.click('[aria-label="Back to artifact"]')
          await page.waitFor("document.querySelector('[data-testid=artifact-workspace]')===null")
          await artifactMenu(page, "Source and history")
          await page.waitFor("document.querySelector('[data-testid=artifact-manager] label input')")
          await page.type(
            "[data-testid=artifact-manager] label input",
            `Welcome ${width} ${theme}`,
            {
              replace: true,
            },
          )
          await page.click('[aria-label="Save artifact details"]')
          await page.waitFor(
            `document.querySelector('[data-testid=task-head] h1').textContent.includes(${JSON.stringify(`Welcome ${width} ${theme}`)})`,
          )
          expect(await Bun.file(join(caseDir(), "artifacts/welcome.html")).text()).toContain(
            `Welcome ${width} ${theme}`,
          )
          // Saving the details goes on after the name changes: it reads the source and history again and
          // puts the stored source back into the editor, so a source typed before it ends is overwritten
          // and the save stays disabled. The page says "Artifact saved" when it has finished.
          await page.waitFor(
            "document.querySelector('[data-testid=artifact-manager] [role=status]')?.textContent==='Artifact saved'",
          )
          await page.evaluate(SHOW("Source"))
          await page.type(".dm-source", board(`Source ${width} ${theme}`), { replace: true })
          await page.click('[aria-label="Save artifact source"]')
          await page.waitFor(
            `document.querySelector('[data-testid=task-head] h1').textContent.includes(${JSON.stringify(`Source ${width} ${theme}`)})`,
          )
          await page.evaluate(SHOW("History"))
          await page.waitFor("document.querySelector('[data-testid=artifact-restore]')")
          await page.click("[data-testid=artifact-restore]")
          await page.waitFor(
            `document.querySelector('[data-testid=task-head] h1').textContent.includes(${JSON.stringify(`Welcome ${width} ${theme}`)})`,
          )
          expect(
            await page.evaluate<number>("document.documentElement.scrollWidth-innerWidth"),
          ).toBeLessThanOrEqual(1)
          if (process.env.QUALITYLAYER_DOCS_SHOTS)
            await Bun.write(
              `${process.env.QUALITYLAYER_DOCS_SHOTS}/details-${width}-${theme}.png`,
              await page.screenshot(),
            )
          expect(page.errors).toEqual([])
        } finally {
          await browser.close()
        }
      },
    )
