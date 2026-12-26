// No text a person or an agent reads says "Cockpit": the review window is the QualityLayer
// App. What stays is the identifiers: state files (`cockpit.lock`, `cockpit.token`, …), the
// `cockpit` config key and reply field, QUALITYLAYER_NO_COCKPIT, and the `cockpit` command that
// keeps working as the older name. Each source is read the way its reader meets it: the built
// SPA's strings, the skill, the phase texts, the schemas and templates an agent gets, the mod,
// the command line's help and the page shell a browser loads.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { builtUiAssetPath } from "../helpers/built-assets.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const root = join(import.meta.dir, "..", "..")
const workflow = join(root, "src", "workflow")

/** Identifiers and commands that keep the old name: removed before a text is searched. */
const ALLOWED = [
  /cockpit\.(?:lock|token|sessions|starting|opened|mentioned)/g,
  // The server's port is the `cockpit` config key's `port`, typed as `settings set cockpit.port <n>`.
  /cockpit\.port/g,
  /QUALITYLAYER_NO_COCKPIT/g,
  /qualitylayer cockpit/g,
  /· cockpit (?:stop|link)/g,
  /^cockpit \(the older name of the same review window; it keeps working\):$/gm,
]

/** The lines of `text` that still name the Cockpit, each cut to what surrounds the word. */
function hits(text: string, caseSensitive: boolean): string[] {
  const cleaned = ALLOWED.reduce((rest, allowed) => rest.replace(allowed, ""), text)
  const word = caseSensitive ? /Cockpit/ : /cockpit/i
  return cleaned
    .split("\n")
    .filter((line) => word.test(line))
    .map((line) => line.trim().slice(0, 140))
}

const filesIn = (dir: string, ext: string): string[] =>
  readdirSync(dir)
    .filter((name) => name.endsWith(ext))
    .map((name) => join(dir, name))

describe("no visible Cockpit", () => {
  let repo: TmpRepo
  let server: Cockpit | null = null

  beforeAll(async () => {
    await ensureBuilt()
    repo = await tmpRepo()
  })

  afterAll(async () => {
    await server?.kill()
    repo?.cleanup()
  })

  test("the SPA's strings", () => {
    // The identifiers in a bundle are lower-case properties, so the capitalised word is the text.
    const routes = readdirSync(dirname(builtUiAssetPath("app.js.bundle"))).filter((name) =>
      /^route-\d+\.js\.bundle$/.test(name),
    )
    expect(routes.length).toBeGreaterThan(0)
    const found = ["app.js.bundle", "app.css.bundle", ...routes].flatMap((name) =>
      hits(readFileSync(builtUiAssetPath(name), "utf8"), true).map((line) => `${name}: ${line}`),
    )
    expect(found).toEqual([])
  })

  test("the skill, the phase texts, the schemas and the templates an agent reads", () => {
    const files = [
      ...readdirSync(join(root, "src", "skills"), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .flatMap((entry) => filesIn(join(root, "src", "skills", entry.name), ".md")),
      ...filesIn(join(workflow, "phases"), ".md"),
      ...filesIn(join(workflow, "schemas"), ".json"),
      ...filesIn(join(workflow, "artifacts"), ".tmpl"),
    ]
    expect(files.length).toBeGreaterThan(40)
    const found = files.flatMap((file) =>
      hits(readFileSync(file, "utf8"), false).map((line) => `${file.slice(root.length)}: ${line}`),
    )
    expect(found).toEqual([])
  })

  test("the mod's toasts and band", () => {
    const dir = join(workflow, "mod", "qualitylayer", "hooks")
    const files = readdirSync(dir)
      .filter((name) => /\.(ts|tsx)$/.test(name) && !name.endsWith(".test.tsx"))
      .map((name) => join(dir, name))
    expect(files.length).toBeGreaterThan(0)
    const found = files.flatMap((file) =>
      hits(readFileSync(file, "utf8"), true).map((line) => `${file.slice(root.length)}: ${line}`),
    )
    expect(found).toEqual([])
  })

  test("the command line's help names the QualityLayer App", async () => {
    for (const args of [["--help"], ["help", "all"], ["app", "--help"]]) {
      const proc = Bun.spawn([BINARY, ...args], { env: repo.env, stdout: "pipe", stderr: "pipe" })
      const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
      expect(code).toBe(0)
      if (args[1] === "all") expect(out).toContain("QualityLayer App")
      expect(hits(out, false)).toEqual([])
    }
  })

  test("the page shell's tab title is QualityLayer", async () => {
    server = await startCockpit(repo)
    const page = await (await fetch(`${server.base}/`)).text()
    expect(page).toContain("<title>QualityLayer</title>")
    expect(hits(page, false)).toEqual([])
  })
})
