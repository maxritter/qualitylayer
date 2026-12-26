// `artifact list`, `artifact inspect` and `artifact tokens` on the design tokens of a page, and what
// `--refresh` writes: only the reported declarations, only in a draft, and nothing if any file it read
// has changed.

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { readFile, utimes, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { forgetTokenDrift } from "../../src/core/artifact/token-drift.ts"
import { refreshTokens } from "../../src/core/artifact/token-refresh.ts"
import { sourceRevision } from "../../src/core/artifact/workspace.ts"
import { config, page, type World, world } from "../helpers/lastingWorld.ts"

let fixture: World
beforeAll(async () => {
  fixture = await world({ offline: true })
})
afterAll(async () => {
  await fixture?.cleanup()
})
beforeEach(() => forgetTokenDrift())

const design = (accent: string) => `---
colors:
  bg: "#ffffff"
  bg-dark: "#0e1116"
  text: "#15181d"
  text-dark: "#eef1f5"
  accent: "${accent}"
  accent-dark: "#5da3e5"
---
# Design
`

/** The design file now: the accent moved to #c52076. The page declares the old accent; the sheet an old text colour. */
const MOVED = `---
colors:
  bg: "#ffffff"
  bg-dark: "#0e1116"
  text: "#15181d"
  text-dark: "#eef1f5"
  accent: "#c52076"
  accent-dark: "#5da3e5"
  border: "#dfe3e8"
  border-dark: "#2a303a"
---
# Design
`
const CSS = `/* tokens */\n:root{--bg:#ffffff;--text:#111111;--border:#dfe3e8;--radius:4px}\n[data-theme="dark"]{--bg:#0e1116;--text:#eef1f5;--accent:#5da3e5;--border:#2a303a}\n.card{--accent:#ff0000}\n`
const HEAD = `<style>:root{--accent:#2076c5}</style><link rel="stylesheet" href="model.css">`

/** A valid page: the shared helper has no document language, which `artifact check` asks for. */
const pg = (title: string, body = "", head = ""): string =>
  page(title, body, head).replace("<html>", `<html lang="en">`)

type Repo = Awaited<ReturnType<World["repo"]>>

async function run(repo: Repo, ...args: string[]) {
  const result = await artifactCmd(repo.ctx, args)
  if (!result.ok) throw new Error(result.error.message)
  // biome-ignore lint/suspicious/noExplicitAny: the tests read loosely shaped command output
  return result.data as Record<string, any>
}

const refused = async (repo: Repo, ...args: string[]) => {
  const result = await artifactCmd(repo.ctx, args)
  if (result.ok) throw new Error("expected a refusal")
  return result.error.message
}

/** The design file before it moved: the page's accent and the stylesheet's text colour were the file's. */
const OLDER = MOVED.replace('accent: "#c52076"', 'accent: "#2076c5"').replace(
  'text: "#15181d"',
  'text: "#111111"',
)

/** The design file committed as OLDER, then moved to MOVED and committed: a page on the old values is behind. */
async function designMoves(repo: Repo) {
  await repo.write({ "DESIGN.md": OLDER })
  await repo.commit("design")
  await repo.write({ "DESIGN.md": MOVED })
  await repo.commit("design moves")
}

/** A project folder artifact whose page and stylesheet both declare the design file's old tokens. */
async function drifting(name: string) {
  const repo = await fixture.repo(name)
  await designMoves(repo)
  await repo.write({
    "docs/artifacts/app/index.html": pg("App", "<h1>App</h1>", HEAD),
    "docs/artifacts/app/model.css": CSS,
  })
  return repo
}

test("list and inspect say how many tokens differ; tokens lists them", async () => {
  const repo = await drifting("report")
  const listed = await run(repo, "list", "--project")
  expect(listed.project_artifacts.find((r: { name: string }) => r.name === "app").tokens).toEqual({
    state: "drifted",
    count: 2,
  })
  const inspected = await run(repo, "inspect", "app", "--project")
  expect(inspected.tokens).toMatchObject({ state: "drifted", count: 2 })
  expect(inspected.tokens.changed.length).toBe(2)
  expect(inspected.then_do).toBe(
    "2 tokens differ from the design file; run qualitylayer artifact tokens app to see them, or --refresh to update them.",
  )

  const detail = await run(repo, "tokens", "app", "--project")
  expect(detail.revision).toBe(
    sourceRevision(await readFile(join(repo.dir, "docs/artifacts/app/index.html"), "utf8")),
  )
  expect(
    detail.changed.map((c: Record<string, string>) => [c.file, c.theme, c.name, c.value, c.now]),
  ).toEqual([
    ["index.html", "light", "--accent", "#2076c5", "#c52076"],
    ["model.css", "light", "--text", "#111111", "#15181d"],
  ])
})

test("--compact leaves out a page the design file does not apply to", async () => {
  const repo = await fixture.repo("compact")
  await repo.write({ "docs/artifacts/plain.html": page("Plain") })
  const compact = (await run(repo, "list", "--project", "--compact")).artifacts as {
    name: string
    tokens?: unknown
  }[]
  expect(compact.find((r) => r.name === "plain")).not.toHaveProperty("tokens")
  const full = await run(repo, "list", "--project")
  expect(full.project_artifacts[0].tokens).toEqual({ state: "n/a", reason: "no design file" })
})

test("a new page starts current and drifts when the design file changes", async () => {
  const repo = await fixture.repo("new-page")
  await repo.write({ "DESIGN.md": design("#2076c5") })
  await repo.commit("design")
  const made = await run(repo, "new", "settings", "--project")
  expect(made.revision).toBeDefined()
  expect(await readFile(String(made.path), "utf8")).not.toContain("ql:tokens")
  expect((await run(repo, "inspect", "settings", "--project")).tokens).toMatchObject({
    state: "current",
    count: 0,
  })
  await repo.write({ "DESIGN.md": design("#c52076") })
  const later = await run(repo, "inspect", "settings", "--project")
  expect(later.tokens).toMatchObject({ state: "drifted", count: 1 })
  const dark = later.tokens.changed
  expect(dark.map((c: { name: string }) => c.name).sort()).toEqual(["--ql-accent"])
})

test("--refresh rewrites exactly the reported declarations in the page and its stylesheet", async () => {
  const repo = await drifting("refresh")
  const pagePath = join(repo.dir, "docs/artifacts/app/index.html")
  const cssPath = join(repo.dir, "docs/artifacts/app/model.css")
  const before = await readFile(pagePath, "utf8")
  const detail = await run(repo, "tokens", "app", "--project")
  expect(await refused(repo, "tokens", "app", "--project", "--refresh")).toContain("--if-match")
  const done = await run(
    repo,
    "tokens",
    "app",
    "--project",
    "--refresh",
    "--if-match",
    detail.revision,
  )
  expect(done.declarations).toBe(2)
  expect(done.files).toEqual([
    { file: "index.html", declarations: 1 },
    { file: "model.css", declarations: 1 },
  ])
  expect(await readFile(pagePath, "utf8")).toBe(
    before.replace("--accent:#2076c5", "--accent:#c52076"),
  )
  // Only the reported values change; the scoped override, the dark values and the rest are untouched.
  expect(await readFile(cssPath, "utf8")).toBe(CSS.replace("--text:#111111", "--text:#15181d"))
  expect((await run(repo, "tokens", "app", "--project")).tokens).toMatchObject({ state: "current" })
  const history = await run(repo, "history", "app", "--project")
  expect(history.revisions.some((r: { action: string }) => r.action === "saved")).toBe(true)
})

test("--refresh with a stale page revision writes nothing", async () => {
  const repo = await drifting("stale-page")
  const cssPath = join(repo.dir, "docs/artifacts/app/model.css")
  await run(repo, "tokens", "app", "--project")
  expect(
    await refused(repo, "tokens", "app", "--project", "--refresh", "--if-match", "0".repeat(64)),
  ).toContain("changed since")
  expect(await readFile(cssPath, "utf8")).toBe(CSS)
})

test("a stylesheet that changes between the check and the write stops the whole write", async () => {
  const repo = await drifting("stale-css")
  const pagePath = join(repo.dir, "docs/artifacts/app/index.html")
  const cssPath = join(repo.dir, "docs/artifacts/app/model.css")
  const pageBefore = await readFile(pagePath, "utf8")
  const found = await run(repo, "tokens", "app", "--project")
  let tripped = false
  const racing = {
    ...repo.ctx,
    fs: {
      ...repo.ctx.fs,
      readFile: async (path: string) => {
        const text = await repo.ctx.fs.readFile(path)
        if (path === cssPath && !tripped) {
          tripped = true
          await writeFile(cssPath, `${text}/* edited elsewhere */\n`)
          const later = new Date(Date.now() + 5000)
          await utimes(cssPath, later, later)
        }
        return text
      },
    },
  }
  const entry = {
    name: "app",
    file: "docs/artifacts/app/index.html",
    path: pagePath,
    showMe: false,
    folder: { dir: join(repo.dir, "docs/artifacts/app"), pages: ["index.html"] },
  }
  const home = { scope: "project" as const, root: repo.dir, repoId: repo.ref.id }
  const result = await refreshTokens(racing, home, repo.dir, entry, found.revision)
  expect(result.ok).toBe(false)
  if (!result.ok) expect(result.error.message).toContain("model.css changed since it was read")
  expect(await readFile(pagePath, "utf8")).toBe(pageBefore)
  expect(await readFile(cssPath, "utf8")).toBe(`${CSS}/* edited elsewhere */\n`)
})

test("a lasting artifact lists its drift but is refreshed through a task draft", async () => {
  const repo = await fixture.repo("lasting")
  const folder = ".qualitylayer/artifacts/app"
  await designMoves(repo)
  await repo.write({
    [`${folder}/artifact.json`]: config({ entry: "index.html" }),
    [`${folder}/index.html`]: page("App", "<h1>App</h1>", HEAD),
    [`${folder}/model.css`]: CSS,
  })
  const listed = await run(repo, "list", "--lasting")
  expect(listed.lasting_artifacts[0].tokens).toEqual({ state: "drifted", count: 2 })
  const detail = await run(repo, "tokens", "app")
  expect(detail.then_do).toContain("draft on it")
  expect(
    await refused(repo, "tokens", "app", "--refresh", "--if-match", detail.revision),
  ).toContain("changes through a task")
  expect(await readFile(join(repo.dir, folder, "model.css"), "utf8")).toBe(CSS)
})

test("check reports token drift with the names and the revision, and --refresh clears it", async () => {
  const repo = await drifting("check-drift")
  const detail = await run(repo, "tokens", "app", "--project")
  for (const render of [[], ["--render"]]) {
    const checked = await run(repo, "check", "app", "--project", ...render)
    expect(checked.valid).toBe(false)
    expect(checked.findings).toEqual([
      {
        rule: "token-drift",
        message: `2 design tokens differ from the project's design file: --accent, --text. Run qualitylayer artifact tokens app --project --refresh --if-match ${detail.revision}.`,
      },
    ])
  }
  await run(repo, "tokens", "app", "--project", "--refresh", "--if-match", detail.revision)
  const after = await run(repo, "check", "app", "--project")
  expect(after.valid).toBe(true)
  expect(after.findings).toEqual([])
})

test("check lists at most five names and sends a lasting artifact to a task draft", async () => {
  const repo = await fixture.repo("check-lasting")
  // Three colours match, six differ: the list stops at five.
  const matching = ["m1", "m2", "m3"]
  const moved = ["d1", "d2", "d3", "d4", "d5", "d6"]
  const folder = ".qualitylayer/artifacts/app"
  const file = (colour: (name: string) => string) =>
    `---\ncolors:\n${[...matching, ...moved].map((n) => `  ${n}: "${colour(n)}"`).join("\n")}\n---\n# Design\n`
  // The moved colours were #999999 before the design file changed.
  await repo.write({ "DESIGN.md": file((n) => (moved.includes(n) ? "#999999" : "#102030")) })
  await repo.commit("design")
  await repo.write({
    "DESIGN.md": file(() => "#102030"),
    [`${folder}/artifact.json`]: config({ entry: "index.html" }),
    [`${folder}/index.html`]: pg(
      "App",
      "<h1>App</h1>",
      `<style>:root{${matching.map((n) => `--${n}:#102030`).join(";")};${moved.map((n) => `--${n}:#999999`).join(";")}}</style>`,
    ),
  })
  const checked = await run(repo, "check", "app")
  expect(checked.valid).toBe(false)
  const finding = checked.findings.find((f: { rule: string }) => f.rule === "token-drift")
  expect(finding.message).toContain("--d1, --d2, --d3, --d4, --d5, …")
  expect(finding.message).not.toContain("--d6")
  expect(finding.message).toContain("update it in a task draft")
  expect(finding.message).toContain("--on app")
})

test("a page with its own palette or no drift gets no token finding", async () => {
  const own = await fixture.repo("check-own")
  await own.write({
    "DESIGN.md": MOVED,
    "docs/artifacts/own.html": pg(
      "Own",
      "<h1>Own</h1>",
      "<style>:root{--bg:#abcdef;--text:#123456;--accent:#654321}</style>",
    ),
  })
  expect((await run(own, "tokens", "own", "--project")).tokens.state).toBe("n/a")
  expect((await run(own, "check", "own", "--project")).findings).toEqual([])
  const plain = await fixture.repo("check-plain")
  await plain.write({ "docs/artifacts/plain.html": pg("Plain") })
  expect((await run(plain, "check", "plain", "--project")).valid).toBe(true)
})

test("artifact new --on a drifted project artifact starts with the design file's values", async () => {
  const repo = await drifting("draft-project")
  const made = await run(repo, "new", "app-copy", "--on", "app", "--project")
  expect(made.tokens).toBe("updated 2 values to the design file")
  expect(made.revision).toBe(sourceRevision(await readFile(String(made.path), "utf8")))
  const inspected = await run(repo, "inspect", "app-copy", "--project")
  expect(inspected.tokens).toMatchObject({ state: "current" })
  expect((await run(repo, "check", "app-copy", "--project")).valid).toBe(true)
  // The source stays as it was.
  expect((await run(repo, "tokens", "app", "--project")).tokens).toMatchObject({
    state: "drifted",
    count: 2,
  })
})

test("artifact new --on a drifted lasting artifact refreshes every page of the copy", async () => {
  const repo = await fixture.repo("draft-lasting")
  const folder = ".qualitylayer/artifacts/app"
  await designMoves(repo)
  await repo.write({
    [`${folder}/artifact.json`]: config({ entry: "index.html" }),
    [`${folder}/index.html`]: pg("App", "<h1>App</h1>", HEAD),
    [`${folder}/other.html`]: pg("Other", "<h1>Other</h1>", HEAD),
    [`${folder}/model.css`]: CSS,
  })
  const made = await run(repo, "new", "app-draft", "--on", "app")
  expect(made.tokens).toMatch(/^updated \d+ values? to the design file$/)
  expect(await readFile(join(repo.dir, "docs/artifacts/app-draft/model.css"), "utf8")).toBe(
    CSS.replace("--text:#111111", "--text:#15181d"),
  )
  for (const pageName of ["index", "other"]) {
    const html = await readFile(join(repo.dir, `docs/artifacts/app-draft/${pageName}.html`), "utf8")
    expect(html).toContain("--accent:#c52076")
  }
  expect((await run(repo, "tokens", "app-draft", "--project")).tokens).toMatchObject({
    state: "current",
  })
  // The lasting artifact itself is untouched.
  expect(await readFile(join(repo.dir, folder, "model.css"), "utf8")).toBe(CSS)
})

test("artifact new --on an artifact that is already current says nothing about tokens", async () => {
  const repo = await fixture.repo("draft-current")
  await repo.write({ "DESIGN.md": design("#2076c5") })
  await run(repo, "new", "settings", "--project")
  const made = await run(repo, "new", "settings-copy", "--on", "settings", "--project")
  expect(made).not.toHaveProperty("tokens")
  expect((await run(repo, "inspect", "settings-copy", "--project")).tokens.state).toBe("current")
})

test("a task draft on a drifted lasting artifact starts current and says so", async () => {
  const repo = await fixture.repo("draft-task")
  const folder = ".qualitylayer/artifacts/app"
  await designMoves(repo)
  await repo.write({
    [`${folder}/artifact.json`]: config({ entry: "index.html" }),
    [`${folder}/index.html`]: pg("App", "<h1>App</h1>", HEAD),
    [`${folder}/model.css`]: CSS,
  })
  const task = await repo.task("Token drift in a task")
  const inTask = {
    ...repo,
    ctx: {
      ...repo.ctx,
      env: {
        ...repo.ctx.env,
        get: (name: string) => (name === "QUALITYLAYER_TASK" ? task.slug : repo.ctx.env.get(name)),
      },
    },
  }
  const made = await run(inTask, "new", "app-draft", "--on", "app")
  expect(made).toMatchObject({ scope: "task", tokens: "updated 2 values to the design file" })
  expect((await run(inTask, "tokens", "app-draft")).tokens).toMatchObject({ state: "current" })
  expect((await run(inTask, "check", "app-draft")).valid).toBe(true)
  expect(await readFile(join(repo.dir, folder, "model.css"), "utf8")).toBe(CSS)
})

// ---------------------------------------------------------------- only values the design file held before

/** The accent a seeded page declares, light theme. */
const accentOf = (html: string): string | undefined =>
  /--ql-accent:\s*(#[0-9a-f]{6})/i.exec(html)?.[1]

test("the design moved on: the page drifts, --refresh and a new draft take the design file's value", async () => {
  const repo = await fixture.repo("follows")
  await repo.write({ "DESIGN.md": design("#2076c5") })
  await repo.commit("design")
  const made = await run(repo, "new", "settings", "--project")
  expect(accentOf(await readFile(String(made.path), "utf8"))).toBe("#2076c5")
  await repo.write({ "DESIGN.md": design("#c52076") })
  await repo.commit("design moves")

  const detail = await run(repo, "tokens", "settings", "--project")
  expect(detail.tokens).toEqual({ state: "drifted", count: 1 })
  expect(detail.changed).toMatchObject([{ name: "--ql-accent", value: "#2076c5", now: "#c52076" }])
  const finding = (await run(repo, "check", "settings", "--project")).findings.find(
    (f: { rule: string }) => f.rule === "token-drift",
  )
  expect(finding.message).toContain("--ql-accent")

  const draft = await run(repo, "new", "settings-copy", "--on", "settings", "--project")
  expect(draft.tokens).toBe("updated 1 value to the design file")
  expect(accentOf(await readFile(String(draft.path), "utf8"))).toBe("#c52076")
  // The source stays as it was until it is refreshed itself.
  expect(accentOf(await readFile(String(made.path), "utf8"))).toBe("#2076c5")
  const done = await run(
    repo,
    "tokens",
    "settings",
    "--project",
    "--refresh",
    "--if-match",
    detail.revision,
  )
  expect(done.declarations).toBe(1)
  expect(accentOf(await readFile(String(made.path), "utf8"))).toBe("#c52076")
})

test("a colour the design file never held is kept: no finding, no refresh, a new draft keeps it", async () => {
  const repo = await fixture.repo("deliberate")
  await repo.write({ "DESIGN.md": design("#2076c5") })
  await repo.commit("design")
  const made = await run(repo, "new", "settings", "--project")
  const path = String(made.path)
  await writeFile(path, (await readFile(path, "utf8")).replace("#2076c5", "#00aa55"))
  await repo.write({ "DESIGN.md": design("#c52076") })
  await repo.commit("design moves")

  const detail = await run(repo, "tokens", "settings", "--project")
  expect(detail.tokens).toEqual({ state: "current", count: 0 })
  expect(detail.changed).toEqual([])
  expect(
    (await run(repo, "check", "settings", "--project")).findings.map(
      (f: { rule: string }) => f.rule,
    ),
  ).not.toContain("token-drift")
  const refreshed = await run(
    repo,
    "tokens",
    "settings",
    "--project",
    "--refresh",
    "--if-match",
    detail.revision,
  )
  expect(refreshed.declarations).toBe(0)

  const draft = await run(repo, "new", "settings-copy", "--on", "settings", "--project")
  expect(draft).not.toHaveProperty("tokens")
  expect(accentOf(await readFile(String(draft.path), "utf8"))).toBe("#00aa55")
  expect(accentOf(await readFile(path, "utf8"))).toBe("#00aa55")
})

test("one token behind and one chosen: only the one that is behind is reported and rewritten", async () => {
  const repo = await fixture.repo("mixed")
  await designMoves(repo)
  const chosen = CSS.replace("--text:#111111", "--text:#abcdef")
  await repo.write({
    "docs/artifacts/app/index.html": pg("App", "<h1>App</h1>", HEAD),
    "docs/artifacts/app/model.css": chosen,
  })
  const detail = await run(repo, "tokens", "app", "--project")
  expect(detail.tokens).toEqual({ state: "drifted", count: 1 })
  expect(detail.changed.map((c: Record<string, string>) => [c.file, c.name, c.value])).toEqual([
    ["index.html", "--accent", "#2076c5"],
  ])
  const pagePath = join(repo.dir, "docs/artifacts/app/index.html")
  const before = await readFile(pagePath, "utf8")
  await run(repo, "tokens", "app", "--project", "--refresh", "--if-match", detail.revision)
  expect(await readFile(pagePath, "utf8")).toBe(
    before.replace("--accent:#2076c5", "--accent:#c52076"),
  )
  expect(await readFile(join(repo.dir, "docs/artifacts/app/model.css"), "utf8")).toBe(chosen)

  const draft = await run(repo, "new", "app-copy", "--on", "app", "--project")
  expect(draft).not.toHaveProperty("tokens")
  expect(await readFile(String(draft.path), "utf8")).toContain("--text:#abcdef")
})
