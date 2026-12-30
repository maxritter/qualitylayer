// Takes the App pictures of the Workflow model from the App's own demo, light and dark, into pictures/.
//
//   bun run dev:ui --port 5191                    the demo, from qualitylayer/ in another terminal
//   node sources/pictures.mjs http://127.0.0.1:5191 [name …]     from this folder
//
// Needs `cwebp`; CHROME_PATH names another Chromium than the one Playwright brings. A picture is a moment of the demo, the clicks that open its state, and what is cut out of it.
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { assertFrameWidths } from "../../../../../docs/site/tools/frame-width.mjs"

const site = new URL("../../../../../docs/site/package.json", import.meta.url)
const { chromium } = createRequire(site)("playwright")

const BILLING = "#/task/platform~demo"
const at = (moment, more = "") => `/app-demo/?moment=${moment}&story&run=plan-ready${more}${BILLING}`
/** A page of the demo as its agent drew it, without the App around it. */
const drawn = (file) => ({ url: new URL(`../../../../src/ui/demo/pages/${file}.html`, import.meta.url).href, height: 1000 })
/** Opens a row of Behind this page. */
const open = (fact) => async (page) => {
  const row = page.getByTestId(BEHIND).locator(`button[data-fact="${fact}"]`)
  await row.scrollIntoViewIfNeeded()
  await row.click()
  await page.getByTestId("behind-panel").waitFor()
}

/** Without the agent's panel a working page has its second column. */
const alone = (page) => page.getByRole("button", { name: "Hide the agent and files" }).click()

/** The page a stop shows, inside its frame. */
const inPage = (page) => page.getByTestId("stop-page").frameLocator("iframe").first()

/** The rows, with what one of them opened. */
const BEHIND = "behind-page"

/** `clip`: the test id the picture is cut to; without one it is the window. `top`: only so much of it. */
const PICTURES = {
  "stop-plan": { url: at("plan-approve") },
  "edit-plan": {
    url: at("plan-approve"),
    act: async (page) => {
      await page.getByTestId("stop-edit").click()
      await inPage(page).locator("p").first().click()
    },
  },
  "line-decided": { url: at("plan-approve"), act: open("decided-with-you"), clip: BEHIND, height: 1500 },
  "line-second": { url: at("plan-approve"), act: open("second-opinion"), clip: BEHIND, height: 1500 },
  agreement: { url: at("plan-approve"), act: (page) => page.getByRole("button", { name: "Markdown" }).or(page.getByRole("link", { name: "Markdown" })).first().click(), clip: "doc-reader", height: 1100, top: 800 },
  "stop-question": { url: at("plan-choices") },
  "stop-result": { url: at("verify") },
  "ask-result": {
    url: at("verify"),
    act: async (page) => {
      await page.getByTestId("stop-edit").click()
      await inPage(page).locator("p").first().click()
      await page.getByTestId("spot-tools").getByRole("button", { name: "Tell the agent…" }).click()
      await page.getByTestId("quick-ask").getByRole("textbox").fill("Say what Finance has to do first")
    },
  },
  "proof-left": { url: at("verify-left"), clip: "stop-proof", height: 1500 },
  "proof-open": {
    url: at("verify"),
    act: async (page) => {
      await page.getByTestId("stop-proof").getByRole("button").first().click()
      await page.getByTestId("proof-rows").getByRole("button").last().click()
      await page.getByTestId("proof-dialog").waitFor()
      await page.waitForTimeout(800)
    },
    clip: "proof-dialog",
  },
  "result-plain": { url: at("verify-plain") },
  build: { url: at("now"), act: alone },
  "build-limit": { url: at("impl-limit") },
  checks: { url: at("verify-running"), act: alone },
  reviewer: { url: at("verify-checking"), act: alone },
  "list-planning": { url: at("plan-reading") },
  "list-quiet": { url: at("plan-quiet") },
  "list-review": { url: `/app-demo/?review=running${BILLING}` },
  "list-pr": { url: at("pr-open") },
  "after-approved": { url: at("approved") },
  code: { url: at("verify"), act: (page) => page.getByTestId("code-tab").first().click() },
  "code-live": { url: at("now"), act: (page) => page.getByTestId("code-tab").first().click() },
  "review-page": drawn("usage-export/page-review"),
  "bug-reproduce": drawn("export-timeout/page-reproduce"),
  "bug-root-cause": drawn("export-timeout/page-root-cause"),
  "bug-verify": drawn("export-timeout/page-verify"),
}

const [base, ...names] = process.argv.slice(2)
if (!base) throw new Error("Name the demo's address, for example http://127.0.0.1:5191")
const scratch = mkdtempSync(join(tmpdir(), "ql-workflow-pictures-"))
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
try {
  for (const name of names.length > 0 ? names : Object.keys(PICTURES))
    for (const theme of ["light", "dark"]) {
      const { url, act, clip, height = 860, top } = PICTURES[name]
      const page = await browser.newPage({ viewport: { width: 1360, height }, deviceScaleFactor: 1.25, colorScheme: theme })
      await page.addInitScript((value) => localStorage.setItem("ql:theme", value), theme)
      await page.goto(url.startsWith("file:") ? url : base + url)
      if (url.startsWith("file:")) await page.evaluate((value) => { document.documentElement.dataset.theme = value }, theme)
      await page.locator("main").first().waitFor()
      await page.waitForLoadState("networkidle")
      await page.waitForTimeout(1500)
      if (act) await act(page)
      await page.waitForTimeout(500)
      await assertFrameWidths(page, `${name}-${theme}`)
      const shot = join(scratch, `${name}-${theme}.png`)
      const target = clip ? page.getByTestId(clip).first() : page
      // Rows without a frame of their own get the air they have on the page.
      if (clip === BEHIND || clip === "stop-proof") await target.evaluate((rows) => { rows.style.padding = "20px" })
      const box = top ? await target.boundingBox() : null
      if (box) await page.screenshot({ path: shot, clip: { ...box, height: top } })
      else await target.screenshot({ path: shot })
      const out = fileURLToPath(new URL(`../pictures/${name}-${theme}.webp`, import.meta.url))
      execFileSync("cwebp", ["-quiet", "-q", "82", shot, "-o", out])
      await page.close()
      console.log(`${name}-${theme}.webp`)
    }
} finally {
  await browser.close()
  rmSync(scratch, { recursive: true, force: true })
}
