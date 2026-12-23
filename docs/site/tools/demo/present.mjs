// The live product demo: plays story.mjs on the source App demo (illustrative in-browser data, no account,
// no agent, no network) in a clean Chrome window the presenter shares.
//
//   npm run demo                      present: ⌥→ next beat, ⌥← back, ⌥↓ ⌥↑ chapters, ⌥R restart (or Enter / b here)
//   npm run demo -- --from plan       start at a chapter
//   npm run demo -- --theme light     the App in light theme
//   npm run demo -- --script          print the run sheet: every chapter and beat with what to say
//   npm run demo:check                the visitor's tour and every beat headless, with pictures (check.mjs)
//   npm run demo -- --dev             the source dev server instead of a build, to follow edits as they land
//
// The demo follows the App as the checkout has it: after a UI change, run demo:check and look at the
// pictures. A beat whose control moved fails there with its chapter, not live on stage.
import { createRequire } from "node:module"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { CHAPTERS, DEMO_CHROME_ARGS } from "./story.mjs"
import { startBuilt, startServer } from "./present-server.mjs"
import { preflight, runLive } from "./present-live.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const site = resolve(here, "../..")
const repo = resolve(site, "../..")
const args = process.argv.slice(2)
const value = (name, fallback) => {
  const at = args.indexOf(name)
  if (at < 0) return fallback
  const given = args[at + 1]
  if (!given || given.startsWith("--")) throw new Error(name + " needs a value")
  return given
}
if (args.includes("--help")) {
  console.log("npm run demo -- [--from <chapter>] [--theme dark|light] [--size 1440x900] [--dev | --base-url http://127.0.0.1:<port>]")
  console.log("npm run demo:check -- [--only plan,verify] [--out <folder>]")
  console.log("chapters: " + CHAPTERS.map((chapter) => chapter.id).join(", "))
  process.exit(0)
}
if (args.includes("--script")) {
  for (const [index, chapter] of CHAPTERS.entries()) {
    console.log(`\n${index + 1}. ${chapter.title} — ${chapter.line}`)
    for (const [beat, { note }] of chapter.beats.entries()) console.log(`   ${beat + 1}) ${note}`)
  }
  process.exit(0)
}
const theme = value("--theme", "dark")
if (!["dark", "light"].includes(theme)) throw new Error("--theme is dark or light")
const [width, height] = value("--size", "1440x900").split("x").map(Number)
if (!(width >= 800 && height >= 600)) throw new Error("--size is <width>x<height>, at least 800x600")
let base = value("--base-url")
if (base && !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(base)) throw new Error("Use a loopback source demo")
base = base?.replace(/\/$/, "")

const require = createRequire(resolve(repo, "qualitylayer/package.json"))
const { chromium } = require("@playwright/test")
const overlay = readFileSync(join(here, "overlay.js"), "utf8")
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

let server
let browser
try {
  if (!base) {
    const dev = args.includes("--dev")
    console.log(dev ? "Starting the source App demo…" : "Building the App demo…")
    server = dev ? await startServer(repo) : await startBuilt(repo, site)
    base = server.url
  }
  browser = await chromium.launch({ headless: true, args: DEMO_CHROME_ARGS, ...(existsSync(chrome) ? { executablePath: chrome } : {}) })
  const broken = await preflight(browser, base)
  console.log(broken.length ? broken.join("\n") + "\nFix the checkout, or present anyway and skip those chapters." : `All ${CHAPTERS.length} chapter pages open.`)
  await browser.close()
  browser = undefined
  await runLive({ chromium, chrome, base, theme, overlay, width, height, headless: args.includes("--headless"), from: value("--from", CHAPTERS[0].id) })
} finally {
  await browser?.close()
  await server?.stop()
}
