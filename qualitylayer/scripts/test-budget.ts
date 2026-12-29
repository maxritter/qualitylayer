// How many tests there may be. Tests only ever grew: each fix added one and nothing took one away, until
// a release waited hours for tests that proved nothing new. `bun run test:budget` counts them and refuses
// more than the limits below; `--report` says where they are and which files cost most.
//
// Raising a limit is Max's decision. To add a test at the limit, delete or merge a weaker one
// (TESTING.md, "Which tests to keep"). After a cleanup, lower the limits to what is left.

import { readFile } from "node:fs/promises"
import { join } from "node:path"

const LIMITS = {
  /** Tests that use the App or a page in a real browser: the Playwright checks as they run, and the suite's files with a browser driver. */
  browser: 150,
  all: 1_200,
  /** The website and its backend, docs/site. */
  site: 375,
}

const root = join(import.meta.dir, "..")
const siteRoot = join(root, "../docs/site")
const SITE_TESTS = ["*.test.ts", "{api,scripts,src,tools,workers}/**/*.{test,spec}.{ts,tsx,mjs}"]
const CASE =
  /^\s*(?:test|it|inApp)(?:\.(?:concurrent|(?:each|skipIf|if|only|failing)\([^\n]*\)))?\(/gm
const DRIVES_BROWSER = /(?:helpers\/chrom(?:e|ium)|scripts\/chrome)\.ts"/

/** `browser`: a file of the suite that starts a browser; Playwright counts its own. */
type TestFile = { file: string; tests: number; browser: boolean; seconds: number }

function countTests(file: string, text: string): Omit<TestFile, "seconds"> {
  const browser = !file.startsWith("tests/frontend/") && DRIVES_BROWSER.test(text)
  return { file, tests: text.match(CASE)?.length ?? 0, browser }
}

async function testFiles(): Promise<TestFile[]> {
  const seconds: Record<string, number> = JSON.parse(
    await readFile(join(root, "scripts/test-timings.json"), "utf8"),
  )
  const files = await Array.fromAsync(new Bun.Glob("tests/**/*.{test,spec}.{ts,tsx}").scan(root))
  return Promise.all(
    files.map(async (file) => ({
      ...countTests(file, await readFile(join(root, file), "utf8")),
      seconds: seconds[file] ?? 0,
    })),
  )
}

/** The website's tests; a copy without the key reads the encrypted ones as none. */
async function siteTestFiles(): Promise<TestFile[]> {
  const found = await Promise.all(
    SITE_TESTS.map((glob) => Array.fromAsync(new Bun.Glob(glob).scan(siteRoot))),
  )
  return Promise.all(
    found.flat().map(async (file) => {
      const { tests } = countTests(file, await readFile(join(siteRoot, file), "utf8"))
      return { file: `docs/site/${file}`, tests, browser: false, seconds: 0 }
    }),
  )
}

/** The Playwright checks as they run: a loop over widths or states makes many of one line. */
function browserChecks(): number {
  const listed = Bun.spawnSync(
    [
      process.execPath,
      "x",
      "--no-install",
      "playwright",
      "test",
      "--list",
      "--config",
      "playwright.ui.config.ts",
    ],
    { cwd: root, stdout: "pipe", stderr: "inherit" },
  )
  const found = /^Total: (\d+) tests?/m.exec(listed.stdout.toString())?.[1]
  if (listed.exitCode !== 0 || found === undefined)
    throw new Error("Playwright could not list its tests; its message is above.")
  return Number(found)
}

const KINDS = { browser: "Browser tests", all: "All tests", site: "Website tests" } as const

const total = (files: TestFile[]) => files.reduce((sum, { tests }) => sum + tests, 0)

function report(files: TestFile[]): void {
  const folders = Map.groupBy(files, ({ file }) => file.split("/")[1] ?? "")
  const rows = [...folders].map(([folder, own]) => ({
    folder,
    files: own.length,
    tests: total(own),
    minutes: Math.round(own.reduce((sum, { seconds }) => sum + seconds, 0) / 6) / 10,
  }))
  console.table(rows.sort((a, b) => b.minutes - a.minutes))
  console.table(files.toSorted((a, b) => b.seconds - a.seconds).slice(0, 40))
}

async function main(args: string[]): Promise<number> {
  const files = await testFiles()
  const site = await siteTestFiles()
  if (args.includes("--report")) {
    report(files)
    console.table(site.toSorted((a, b) => b.tests - a.tests).slice(0, 15), ["file", "tests"])
  }
  const counted = {
    browser: browserChecks() + total(files.filter(({ browser }) => browser)),
    all: total(files),
    site: total(site),
  }
  let over = false
  for (const kind of ["browser", "all", "site"] as const) {
    const line = `${KINDS[kind]}: ${counted[kind]} of ${LIMITS[kind]}`
    if (counted[kind] <= LIMITS[kind]) console.log(line)
    else {
      over = true
      console.error(
        `${line}. Delete or merge weaker ones first (TESTING.md, "Which tests to keep"); only Max raises the limit.`,
      )
    }
  }
  return over ? 1 : 0
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
