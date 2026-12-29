// Opens every page of the App Model in headless Chromium, light, as the Artifacts library packs it. It fails on
// a page error, a page that does not load and a blank page. From qualitylayer/, after `bun run app:model`:
//
//   bun artifacts/app/check/model-check.ts             every page
//   PAGES=board,terminal THEME=dark bun artifacts/app/check/model-check.ts
import { readdirSync } from "node:fs"
import { chromium } from "@playwright/test"
import { serveAppModels } from "../serve.ts"

const all = readdirSync(new URL("../app-model/", import.meta.url)).filter((name) => name.endsWith(".html"))
const pages = process.env.PAGES?.split(",").map((name) => `${name}.html`) ?? all
const colorScheme = process.env.THEME === "dark" ? "dark" : "light"
const server = serveAppModels(0)
const browser = await chromium.launch()
const failures: string[] = []

async function check(name: string) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme })
  page.on("pageerror", (error) => failures.push(`${name}: ${error.message}`))
  const response = await page.goto(`http://127.0.0.1:${server.port}/app-model/${name}`)
  if (response?.ok()) {
    const drawn = page.waitForFunction(() => document.body.innerText.trim().length > 20, undefined, { timeout: 15_000 })
    await drawn.catch(() => failures.push(`${name}: blank`))
    await page.waitForTimeout(1000)
  } else failures.push(`${name}: HTTP ${response?.status()}`)
  await page.close()
}

const queue = [...pages]
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let name = queue.shift(); name; name = queue.shift()) await check(name)
  }),
)
await browser.close()
server.stop(true)
console.log(failures.length === 0 ? `✔ ${pages.length} pages drawn` : `✖ ${failures.join("\n  ")}`)
process.exit(failures.length === 0 ? 0 : 1)
