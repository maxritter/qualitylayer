// Builds the demo's drawn pages: `bun src/ui/demo/pages/source/build.ts`. A page is written as its own sections
// (`<task>/page-<stop>.html`), the product's screens are `parts/`, and a built screen is a picture Chrome takes
// of such a part while it runs. What lands beside this folder is one self-contained file for each page.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { chromium, type Page } from "@playwright/test"
import { macHeadlessShell } from "../../../../../scripts/chrome.ts"
import { OCTOBER_REQUESTS } from "../../flagship-mockups.ts"
import { capped } from "../cap.ts"
import { SHOTS, type Shot } from "./shots.ts"

const HERE = import.meta.dirname
const read = (file: string) => readFileSync(join(HERE, file), "utf8")
const dataUrl = (type: string, bytes: Uint8Array) =>
  `data:${type};base64,${Buffer.from(bytes).toString("base64")}`

const FONT = dataUrl("font/woff2", readFileSync(join(HERE, "../../../fonts/geist-latin.woff2")))
const squeeze = (css: string) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/ ?([{};]) ?/g, "$1")
    .trim()
const CSS = `${squeeze(read("page.css")).replace("geist.woff2", FONT)}\n${squeeze(read("acme.css"))}`
const SCRIPT = read("page.js").trim()
const ACME = read("acme.js").trim()

/** October's requests as bars over a scale of 8,000 a day. */
function october(): string {
  const bars = OCTOBER_REQUESTS.map((n, i) => {
    const day = (4 + i) % 7
    const quiet = day === 0 || day === 6 ? ' class="we"' : ""
    return `<i${quiet} style="height:${((n / 8000) * 100).toFixed(1)}%" title="${i + 1} October: ${n.toLocaleString("en-US")} requests"></i>`
  }).join("")
  const lines = [2, 4, 6]
    .map((k) => `<span style="bottom:${k * 12.5}%"><b>${k}k</b></span>`)
    .join("")
  return `<div class="plot">${lines}${bars}</div><div class="days"><span>1 October</span><span>31 October</span></div>`
}

/** What differs between two pictures of one part: who looks at it, or whose invoice it is. */
const VARIANTS: Record<string, Record<string, string>> = {
  finance: {
    person: "Priya Shah · Finance",
    initials: "PS",
    mode: read("parts/mode-finance.html"),
  },
  support: {
    person: "Tom Becker · Support",
    initials: "TB",
    mode: read("parts/mode-support.html"),
  },
  used: {
    account: "Northwind Traders",
    number: "42",
    logo: "NT",
    file: read("parts/usage-file.html"),
  },
  empty: {
    account: "Fresh Start",
    number: "57",
    logo: "FS",
    file: read("parts/usage-file-empty.html"),
  },
  broken: {
    account: "Fresh Start",
    number: "57",
    logo: "FS",
    file: read("parts/usage-error.html"),
  },
  // One invoice, made on 31 October at 20:00 UTC, which is 1 November at 5:00 in Tokyo.
  before: {
    customer: "Sakura Foods",
    number: "INV-2026-1098",
    total: "$472.00",
    date: "31 Oct 2026",
  },
  tokyo: {
    customer: "Sakura Foods",
    number: "INV-2026-1098",
    total: "$472.00",
    date: "1 Nov 2026",
  },
  none: {
    customer: "Delta Print",
    number: "INV-2026-1101",
    total: "$118.00",
    date: "31 Oct 2026 (UTC)",
  },
}

/** A part of the product as markup; `name:variant` picks what is filled in. */
export function part(name: string): string {
  const [file = "", variant = "finance"] = name.split(":")
  const values: Record<string, string> = {
    ...VARIANTS[variant],
    october: october(),
    "cap-screen": "<!--cap:screen-->",
  }
  return read(`parts/${file}.html`)
    .trim()
    .replace(/\{\{([a-z-]+)\}\}/g, (_, key: string) => values[key]?.trim() ?? missing(key))
}

const missing = (what: string): never => {
  throw new Error(`The demo page names "${what}", which does not exist`)
}

const pageHtml = (head: string, body: string, scripts: string) =>
  `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${head}\n<style>\n${CSS}\n</style></head>\n<body>${body}<script>\n{\n${scripts}\n}\n</script></body></html>\n`

/** Runs a screen of the product and takes its picture, as WebP. */
async function capture(page: Page, name: string, shot: Shot, theme: "light" | "dark") {
  await page.setViewportSize({ width: shot.width, height: 600 })
  const head = `<style>html,body{background:var(--bg)}.acme{border:0!important;border-radius:0!important}.is-new{outline:0!important}</style>`
  await page.setContent(
    pageHtml(
      "",
      (shot.serving ? part(shot.part) : capped(part(shot.part))) + head,
      `${SCRIPT}\n${ACME}`,
    ),
  )
  await page.evaluate((to) => {
    document.documentElement.dataset.theme = to
  }, theme)
  await shot.act?.(page)
  await page.mouse.move(0, 0)
  await page.evaluate(() => document.fonts.ready)
  const png = await page.locator(shot.of ?? ".acme").screenshot({ animations: "disabled" })
  const webp = await page.evaluate(
    async ([source, quality]) => {
      const picture = new Image()
      picture.src = source as string
      await picture.decode()
      const canvas = document.createElement("canvas")
      canvas.width = picture.naturalWidth
      canvas.height = picture.naturalHeight
      canvas.getContext("2d")?.drawImage(picture, 0, 0)
      return canvas.toDataURL("image/webp", quality as number)
    },
    [dataUrl("image/png", png), 0.6] as const,
  )
  const size = await page.locator(shot.of ?? ".acme").boundingBox()
  if (size === null) throw new Error(`${name} drew nothing`)
  console.log(`  ${name} ${theme} ${Math.round(webp.length / 1024)} KB`)
  return { webp, width: Math.round(size.width), height: Math.round(size.height) }
}

/** `code` is the changed file behind the screen: a click on the picture opens it in the App. */
async function shotMarkup(page: Page, name: string, words: string, code = ""): Promise<string> {
  const shot = SHOTS[name] ?? missing(name)
  const light = await capture(page, name, shot, "light")
  const box = `<div class="shot"${code && ` data-ql-code="${code}"`}>`
  const size = `width="${light.width}" height="${light.height}"`
  // Paper is white in both themes: one picture is enough.
  if (shot.paper === true)
    return `${box}<img data-shot="${name}" src="${light.webp}" ${size} alt="${words}"></div>`
  const dark = await capture(page, name, shot, "dark")
  return `${box}<img class="lt" data-shot="${name}" src="${light.webp}" ${size} alt="${words}"><img class="dk" data-shot="${name}" src="${dark.webp}" ${size} alt="${words}"></div>`
}

async function build(page: Page, task: string, file: string): Promise<void> {
  const source = read(`${task}/${file}`)
  const said = (key: string) =>
    new RegExp(`<!-- ${key}: (.+?) -->`).exec(source)?.[1] ?? missing(key)
  let body = source
    .replace(/<!-- (?:title|describe): .+? -->\n/g, "")
    .replace(/\{\{part:([a-z-]+(?::[a-z]+)?)\}\}/g, (_, name: string) => part(name))
  for (const [mark, name = "", code, words = ""] of body.matchAll(
    /\{\{shot:([a-z-]+)(?:@([^|]+))?\|(.+?)\}\}/g,
  ))
    body = body
      .replace(mark, () => "\u0000")
      .replace(
        "\u0000",
        await shotMarkup(page, name, words, code).then((html) => html.replaceAll("$", "$$$$")),
      )
  const own = [...body.matchAll(/<script>([\s\S]*?)<\/script[^>]*>/gi)].map((m) =>
    (m[1] ?? "").trim(),
  )
  const style = [...body.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[0]).join("")
  body = body
    .replace(/<script>[\s\S]*?<\/script[^>]*>\n?/gi, "")
    .replace(/<style>[\s\S]*?<\/style>\n?/g, "")
  const head = `<title>${said("title")}</title>\n<meta name="description" content="${said("describe")}"><meta name="ql:surface" content="desktop">`
  const screens = body.includes('class="acme"') ? [ACME] : []
  const html = pageHtml(
    head,
    `<main class="w">\n${body.trim()}\n</main>`,
    [SCRIPT, ...screens, ...own].join("\n"),
  ).replace("</style></head>", () => `</style>${style}</head>`)
  const left = /\{\{[^{}]+\}\}/.exec(html)
  if (left !== null) throw new Error(`${task}/${file} still holds ${left[0]}`)
  mkdirSync(join(HERE, "..", task), { recursive: true })
  writeFileSync(join(HERE, "..", task, file), html)
  console.log(`${task}/${file}  ${Math.round(html.length / 1024)} KB`)
}

const shell = macHeadlessShell()
const browser = await chromium.launch(shell ? { executablePath: shell } : {})
try {
  const page = await browser.newPage({ deviceScaleFactor: 1.5, reducedMotion: "reduce" })
  page.on("pageerror", (error) => {
    throw error
  })
  const wanted = process.argv[2] ?? ""
  for (const task of readdirSync(HERE, { withFileTypes: true }).filter(
    (d) => d.isDirectory() && d.name !== "parts",
  ))
    for (const file of readdirSync(join(HERE, task.name)))
      if (`${task.name}/${file}`.includes(wanted)) await build(page, task.name, file)
} finally {
  await browser.close()
}
