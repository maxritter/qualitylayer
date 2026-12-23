// Renders every page of the Workflow model in headless Chrome, light and dark (the pages' own data-theme),
// at 1440, 1024 and 390, and writes full-page screenshots to artifacts/app/.shots/. It fails on a page error,
// a page with no body, or a page that scrolls sideways at a desktop width.
//
//   bun artifacts/app/check/workflow-check.ts            from qualitylayer/ (starts its own model server)
//   MODEL_URL=http://127.0.0.1:8766/workflow bun artifacts/app/check/workflow-check.ts   against a running one
//   PAGES=plan,review WIDTHS=1440 THEMES=dark bun artifacts/app/check/workflow-check.ts   a narrower run
import { mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { openChrome } from "./cdp.ts"
import { serveAppModels } from "../serve.ts"

const out = new URL("../.shots/", import.meta.url).pathname
mkdirSync(out, { recursive: true })
const folder = new URL("../workflow/", import.meta.url).pathname
const all = readdirSync(folder)
  .filter((name) => name.endsWith(".html"))
  .map((name) => name.replace(/\.html$/, ""))
  .sort((a, b) => (a === "index" ? -1 : b === "index" ? 1 : 0))
const pages = process.env.PAGES ? process.env.PAGES.split(",") : all
const widths = (process.env.WIDTHS ?? "1440,1024,390").split(",").map(Number)
const themes = (process.env.THEMES ?? "light,dark").split(",")
const exe = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

const server = process.env.MODEL_URL ? null : serveAppModels(0)
const base = process.env.MODEL_URL ?? `http://127.0.0.1:${server?.port}/workflow`
const page = await openChrome(exe, 1440, 900)
const failures: string[] = []
try {
  for (const name of pages) {
    if (!all.includes(name)) {
      failures.push(`${name}: no such page`)
      continue
    }
    await page.goto(`${base}/${name}.html`)
    try {
      await page.waitFor("document.readyState === 'complete' && document.querySelector('main')", 60_000)
    } catch (error) {
      failures.push(`${name}: ${(error as Error).message}`)
      continue
    }
    for (const width of widths) {
      for (const theme of themes) {
        await page.viewport(width, 900)
        await page.evaluate(
          `document.documentElement.dataset.theme = ${JSON.stringify(theme)}; document.documentElement.style.colorScheme = ${JSON.stringify(theme)}`,
        )
        await new Promise((resolve) => setTimeout(resolve, 500))
        const height = Number(await page.evaluate("document.documentElement.scrollHeight"))
        const overflow = Number(await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth"))
        await page.viewport(width, Math.min(height + 20, 16_000))
        await new Promise((resolve) => setTimeout(resolve, 300))
        writeFileSync(`${out}wf-${name}-${width}-${theme}.png`, await page.screenshot())
        console.log(`shot wf-${name}-${width}-${theme}.png · height ${height} · horizontal overflow ${overflow}px`)
        if (overflow > 1 && width >= 1024) failures.push(`${name} at ${width} ${theme}: scrolls sideways by ${overflow}px`)
      }
    }
  }
  if (page.errors.length > 0) failures.push(...page.errors.map((error) => `page error: ${error}`))
  console.log("errors:", page.errors.length > 0 ? `\n${page.errors.join("\n")}` : "none")
} finally {
  await page.close()
  server?.stop(true)
}
if (failures.length > 0) {
  console.error(`✖ ${failures.length} problem${failures.length === 1 ? "" : "s"}:\n${failures.map((item) => `  ${item}`).join("\n")}`)
  process.exit(1)
}
console.log(`✔ ${pages.length} pages drawn in ${themes.join(" and ")} at ${widths.join(", ")}`)
