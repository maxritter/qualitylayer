// npm run demo:check: whether the demo on the website works for a visitor. It builds the site, reads computed
// styles of the built App page and plays the guided tour in its own browser player, with a picture of every step.
//
//   npm run demo:check -- [--only plan,verify] [--out <folder>] [--size 1440x900]
//
// The live presentation (present.mjs) is a local tool. Where its files are, its beats run here too.
import { spawn } from "node:child_process"
import { createRequire } from "node:module"
import { existsSync, readFileSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { dirname, extname, join, normalize, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { TERMINAL_FONTS, terminalFontSource } from "../../../../qualitylayer/src/ui/agent-window/fonts.ts"
import { assertSameSource, captureSource } from "../capture-source.mjs"
import { checkStyles, runBrowserTours, TOURS } from "./check-tour.mjs"
import { CHAPTERS, DEMO_CHROME_ARGS } from "./story.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const site = resolve(here, "../..")
const repo = resolve(site, "../..")
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
}

async function build(out) {
  const child = spawn("npx", ["vite", "build", "--outDir", out, "--emptyOutDir", "--logLevel", "error"], { cwd: site, stdio: ["ignore", "pipe", "pipe"] })
  let log = ""
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (log += chunk))
  const code = await new Promise((done, fail) => child.once("error", fail).once("close", done))
  if (code !== 0) throw new Error(`The demo did not build (vite exited ${code}):\n${log.slice(-4000)}`)
}

/** The finished build on a free loopback port, with the App's terminal fonts beside it. */
async function serve(out) {
  const fonts = new Map(TERMINAL_FONTS.map((font) => [`/terminal-fonts/${font.file}`, resolve(repo, "qualitylayer", terminalFontSource(font))]))
  const server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? "/", "http://demo").pathname)
    let file = fonts.get(path) ?? normalize(join(out, path))
    if (!fonts.has(path) && !file.startsWith(out + sep)) return response.writeHead(403).end()
    try {
      if ((await stat(file)).isDirectory()) file = join(file, "index.html")
      const body = await readFile(file)
      response.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body)
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise((done) => server.listen(0, "127.0.0.1", done))
  return { url: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise((done) => server.close(done)) }
}

function options(args) {
  const value = (name, fallback) => {
    const at = args.indexOf(name)
    if (at < 0) return fallback
    if (!args[at + 1] || args[at + 1].startsWith("--")) throw new Error(name + " needs a value")
    return args[at + 1]
  }
  const [width, height] = value("--size", "1440x900").split("x").map(Number)
  if (!(width >= 1024 && height >= 600)) throw new Error("--size is <width>x<height>, at least 1024x600")
  const only = value("--only")?.split(",")
  const unknown = only?.filter((id) => !CHAPTERS.some((chapter) => chapter.id === id)) ?? []
  if (unknown.length) throw new Error(`No chapter ${unknown.join(", ")}. Chapters: ${CHAPTERS.map((chapter) => chapter.id).join(", ")}`)
  return { width, height, only, out: resolve(value("--out", join(tmpdir(), "qualitylayer-demo-check"))) }
}

/** The presenter's own check of the same beats, where the presentation tool is installed. */
async function presenterProblems(browser, opts) {
  const file = join(here, "present-check.mjs")
  if (!existsSync(file)) return 0
  const { runCheck } = await import(file)
  return runCheck(browser, { ...opts, theme: "dark", overlay: readFileSync(join(here, "overlay.js"), "utf8") })
}

async function record(source, status, opts) {
  const receipt = {
    ...source,
    status,
    mode: "private-source-build",
    checkedAt: new Date().toISOString(),
    chapters: CHAPTERS.map((chapter) => chapter.id).filter((id) => !opts.only || opts.only.includes(id)),
    tours: TOURS,
    viewport: { width: opts.width, height: opts.height },
  }
  const text = JSON.stringify(receipt, null, 2) + "\n"
  await writeFile(join(opts.out, "demo-check.json"), text)
  if (!opts.only && source.sourceDirtyFiles.length === 0) await writeFile(join(site, "public/product/demo-check.json"), text)
}

const opts = options(process.argv.slice(2))
await mkdir(opts.out, { recursive: true })
const source = captureSource(repo, { review: true })
const scratch = await mkdtemp(join(tmpdir(), "ql-demo-check-"))
let server
let browser
try {
  console.log("Building the website…")
  await build(join(scratch, "site"))
  server = await serve(join(scratch, "site"))
  const { chromium } = createRequire(resolve(repo, "qualitylayer/package.json"))("@playwright/test")
  browser = await chromium.launch({ headless: true, args: DEMO_CHROME_ARGS, ...(existsSync(CHROME) ? { executablePath: CHROME } : {}) })
  const run = { ...opts, base: server.url }
  const problems = (await checkStyles(browser, run)) + (await presenterProblems(browser, run)) + (await runBrowserTours(browser, run))
  assertSameSource(source, captureSource(repo, { review: true }))
  await record(source, problems ? "failed" : source.sourceDirtyFiles.length ? "unqualified" : "passed", opts)
  console.log(`${problems ? `${problems} problem(s)` : "The demo works"}; pictures in ${opts.out}`)
  process.exitCode = problems ? 1 : 0
} catch (error) {
  await record(source, "failed", opts)
  throw error
} finally {
  await browser?.close()
  await server?.stop()
  await rm(scratch, { recursive: true, force: true })
}
