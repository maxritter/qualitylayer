// Share and Open shared by command, between two people with a home and a repository each. The page
// goes through a server that answers as ShipStatic does.

import { afterAll, afterEach, beforeEach, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { openSharedCmd } from "../../src/cli/commands/open-shared.ts"
import { planCmd } from "../../src/cli/commands/plan.ts"
import { verifyOrExportCmd } from "../../src/cli/commands/verify.ts"
import { runCanvas } from "../../src/core/artifact/canvas.ts"
import { addArtifactComment } from "../../src/core/gate/comments.ts"
import { planPayload } from "../../src/core/next/plan.ts"
import { projectRuntimeDir } from "../../src/core/paths.ts"
import { readBundle } from "../../src/core/share/bundle-read.ts"
import { originalIntact, readAdoption } from "../../src/core/task/adoption.ts"
import { listTasks, patchReadme } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { findChrome } from "../../src/server/render.ts"
import { person, type Shared, stdin } from "../helpers/shareWorld.ts"
import { shipstatic } from "../helpers/shipstatic.ts"
import { cleanWorlds, draw, planned, reproduced, unwrap, type World } from "../helpers/stopWorld.ts"

const chrome = findChrome((name) => process.env[name])
let ship: ReturnType<typeof shipstatic>
beforeEach(() => {
  ship = shipstatic()
})
afterEach(() => ship.stop())
afterAll(cleanWorlds)

/** A picture of one pixel. */
const DOT =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

const page = (words: string, more = "") =>
  `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Tide table</title><meta name="description" content="High and low water"></head><body><main id="top"><h1>${words}</h1>${more}</main></body></html>\n`

async function drawArtifact(w: World, files: Record<string, string | Uint8Array>) {
  for (const [path, content] of Object.entries(files)) {
    const at = join(w.cwd, "docs/artifacts", path)
    await mkdir(join(at, ".."), { recursive: true })
    await writeFile(at, content)
  }
}

const share = async (ctx: Ctx, args: string[]) =>
  unwrap(await artifactCmd(ctx, ["share", ...args])) as Shared
const openAs = async (ctx: Ctx, args: string[], input?: string) =>
  unwrap(await openSharedCmd(ctx, args, stdin(input ?? ""))) as Record<string, unknown>

test("a version that comes back to a folder a test runner looks into gets its own, and that is what is said", async () => {
  const [anna, ben] = [await person(ship), await person(ship)]
  await drawArtifact(anna, {
    "tests/index.html": page("One", '<a href="spec.html">More</a>'),
    "tests/spec.html": page("More"),
  })
  const mine = join(anna.cwd, "docs/artifacts/tests/index.html")
  const { file } = await openAs(ben.ctx, [(await share(anna.ctx, ["tests"])).url])
  expect(file).toMatch(/^docs\/artifacts\/shared-[a-z-]+\/index\.html$/)
  const his = join(ben.cwd, String(file))
  await writeFile(his, (await readFile(his, "utf8")).replace("One", "Two"))
  const { url } = await share(ben.ctx, [basename(join(his, ".."))])

  const asks = await openAs(anna.ctx, [url])
  expect(asks.message).toContain("puts this one into a folder of its own and leaves the old one")
  const said = await openAs(anna.ctx, [url, "--new-version"])
  expect(said).toMatchObject({ opened: true, stayed: "docs/artifacts/tests/index.html" })
  expect(said.message).toContain("a folder called tests, which stays as it was")
  expect(said.message).not.toContain("in place")
  expect(await readFile(join(anna.cwd, String(said.file)), "utf8")).toContain("Two")
  expect(await readFile(mine, "utf8")).toContain("One")
  // From now on the folder of its own is the copy; the old one is no choice any more.
  expect((await openAs(anna.ctx, [url])).message).toContain("This version is here already")
}, 60_000)

test("an artifact goes to another person, comes back changed and becomes the next version", async () => {
  const [anna, ben] = [await person(ship), await person(ship)]
  await drawArtifact(anna, { "tide.html": page("High water at six") })
  const canvas = unwrap(await runCanvas(anna.ctx, homeOf(anna), "docs/artifacts/tide.html"))
  const forked = unwrap(
    await runCanvas(anna.ctx, homeOf(anna), "docs/artifacts/tide.html", {
      ...{ kind: "fork", from: "main", expected: canvas.revision },
      sourceRevision: canvas.sourceRevision,
    }),
  )
  unwrap(
    await runCanvas(anna.ctx, homeOf(anna), "docs/artifacts/tide.html", {
      ...{ kind: "note", text: "Is spring tide in here?", expected: forked.revision },
    }),
  )
  const first = await share(anna.ctx, ["tide", "--project"])
  expect(first).toMatchObject({ version: 1, holds: "1 page, 1 variation, 1 note" })

  const opened = await openAs(ben.ctx, [first.url])
  expect(opened).toMatchObject({ opened: true, artifact: "tide-table", version: 1 })
  const file = join(ben.cwd, "docs/artifacts/tide-table.html")
  expect(await readFile(file, "utf8")).toBe(page("High water at six"))
  const beside = unwrap(await runCanvas(ben.ctx, homeOf(ben), "docs/artifacts/tide-table.html"))
  expect(beside.variations).toHaveLength(1)
  expect(beside.frames.map(({ note }) => note)).toContain("Is spring tide in here?")
  expect(await ben.git("status", "--porcelain")).toBe("")

  await writeFile(file, page("High water at seven"))
  const second = await share(ben.ctx, ["tide-table", "--project"])
  expect(second.version).toBe(2)

  const asked = await openAs(anna.ctx, [second.url])
  expect(asked).toMatchObject({ opened: false })
  expect(asked.message).toContain("--new-version")
  const taken = await openAs(anna.ctx, [second.url, "--new-version"])
  expect(taken).toMatchObject({ opened: true, artifact: "tide" })
  expect(await readFile(join(anna.cwd, "docs/artifacts/tide.html"), "utf8")).toBe(
    page("High water at seven"),
  )
  const history = unwrap(await artifactCmd(anna.ctx, ["history", "tide", "--project"])) as {
    revisions: { id: string }[]
  }
  expect(history.revisions.length).toBeGreaterThan(1)
  const copy = await openAs(anna.ctx, [second.url, "--copy"])
  expect(copy.artifact).toBe("tide-table")
}, 60_000)

const homeOf = (w: World) => ({ scope: "project" as const, root: w.cwd, repoId: w.repo.id })

test("a folder travels with its files and is one page for a browser", async () => {
  const [anna, ben] = [await person(ship), await person(ship)]
  const picture = new Uint8Array(Buffer.from(DOT, "base64"))
  await drawArtifact(anna, {
    "harbour/index.html": page(
      "Harbour",
      '<link rel="stylesheet" href="look/main.css"><img src="look/a.png" alt=""><a href="times.html">Times</a>',
    ),
    "harbour/times.html": page("Times"),
    "harbour/look/main.css": "h1{color:teal}\r\n",
    "harbour/look/a.png": picture,
    "harbour/deploy.key": "not a page",
    "harbour/.env": "SECRET=1",
  })
  const shared = await share(anna.ctx, ["harbour", "--project"])
  const online = ship.pageOf(shared.url)
  expect(online).not.toContain("not a page")
  expect(online).toContain("<h1>Times</h1>")
  const opened = await openAs(ben.ctx, [shared.url])
  const dir = join(ben.cwd, "docs/artifacts", String(opened.artifact))
  expect(await filesUnder(dir)).toEqual([
    "artifact.json",
    "index.html",
    "look/a.png",
    "look/main.css",
    "times.html",
  ])
  expect(await readFile(join(dir, "look/main.css"), "utf8")).toBe("h1{color:teal}\r\n")
  expect((await readFile(join(dir, "look/a.png"))).equals(picture)).toBe(true)
  expect(opened.left_out).toContain("1 file the page does not load")

  await writeFile(join(dir, "times.html"), page("New times"))
  await writeFile(join(dir, "extra.html"), page("Extra"))
  const back = await share(ben.ctx, [String(opened.artifact), "--project"])
  const asked = await openAs(anna.ctx, [back.url])
  expect(asked.message).toContain("keeps the old one whole beside it")
  const taken = await openAs(anna.ctx, [back.url, "--new-version"])
  expect(taken.message).toContain("stays whole beside it as harbour-before-")
  const earlier = await readFile(join(anna.cwd, String(taken.earlier)), "utf8")
  expect(earlier).toContain('<link rel="stylesheet" href="look/main.css">')
  const here = join(anna.cwd, "docs/artifacts/harbour")
  expect(await readFile(join(here, "times.html"), "utf8")).toBe(page("New times"))
  expect(existsSync(join(here, "extra.html"))).toBe(true)
  // Files that never travelled are still the person's own.
  expect(await readFile(join(here, "deploy.key"), "utf8")).toBe("not a page")
}, 60_000)

test("a plan becomes a task at Plan, quoted and unapproved", async () => {
  const [anna, ben] = [await person(ship), await person(ship)]
  const { task, plan } = await sharedPlan(anna)
  const shared = unwrap(await planCmd(plan, ["share"])) as Shared
  expect(shared.holds).toBe("1 page, 1 design, 1 open comment")
  const online = ship.pageOf(shared.url)
  for (const secret of ["Please keep it quiet", "src/tide.ts", task.slug, anna.cwd, anna.root])
    expect(await everything(online)).not.toContain(secret)

  const asked = await openAs(ben.ctx, [shared.url])
  expect(asked).toMatchObject({ opened: false, kind: "plan" })
  expect(await listTasks(ben.ctx, ben.repo)).toHaveLength(0)

  const opened = await openAs(ben.ctx, [shared.url, "--as", "plan"])
  const [mine] = await listTasks(ben.ctx, ben.repo)
  if (!mine) throw new Error("No task")
  expect(opened).toMatchObject({ opened: true, task: mine.slug })
  expect(mine).toMatchObject({ stage: "plan", origin: "existing-plan" })
  const adoption = await readAdoption(ben.ctx, mine)
  expect(adoption).toMatchObject({ source: { kind: "shared" } })
  expect(adoption?.documents?.map(({ file }) => file)).toEqual([
    "original/plan.md",
    "original/designs/dial.html",
  ])
  expect(await originalIntact(ben.ctx, mine)).toBe(true)
  const brief = await planPayload(ben.ctx, mine)
  const original = brief.original_plan as Record<string, string>
  expect(brief.original_plan).toMatchObject({ from_someone_else: true })
  expect(original.text).toContain("<qualitylayer-found-")
  expect(original.text).toContain("Could it show the moon too?")
  expect(original.agreement).toContain("The tide shows on the dial")
  expect(existsSync(join(mine.dir, "artifacts/dial.html"))).toBe(true)

  await writeFile(join(mine.dir, "original/plan.md"), "changed")
  expect(await originalIntact(ben.ctx, mine)).toBe(false)
}, 60_000)

test("a comment brings nothing along that its page no longer shows", async () => {
  const anna = await person(ship)
  const { task, plan } = await sharedPlan(anna)
  const gone = `Offer for ACME ghp_${"a1B2".repeat(8)}`
  const target = { tag: "p", id: "acme", selector: "#acme", text: gone }
  for (const [remark, spot] of [
    ["Still here", { kind: "text", quote: "A dial with the tide", section: "ACME", target }],
    ["Never sent", { target }],
  ] as const)
    await addArtifactComment(anna.ctx, task, "artifacts/page-plan.html", remark, {
      ...{ x: 1, y: 1 },
      ...spot,
    })
  const shared = unwrap(await planCmd(plan, ["share"])) as Shared & { message: string }
  expect(shared.message).toContain("1 comment is about removed text")
  const online = await everything(ship.pageOf(shared.url))
  expect(online).toContain("Still here")
  expect(online).not.toMatch(/acme|ghp_|Never sent/i)
}, 60_000)

test("a later version of a plan takes the original's place while it is planned", async () => {
  const [anna, ben] = [await person(ship), await person(ship)]
  const { task, plan } = await sharedPlan(anna)
  const first = unwrap(await planCmd(plan, ["share"])) as Shared
  await openAs(ben.ctx, [first.url, "--as", "plan"])
  await draw(task, "plan", page("A dial with the moon"))
  const second = unwrap(await planCmd(plan, ["share"])) as Shared
  expect(second.version).toBe(2)
  await openAs(ben.ctx, [second.url, "--as", "plan", "--new-version"])
  const tasks = await listTasks(ben.ctx, ben.repo)
  expect(tasks).toHaveLength(1)
  const dir = tasks[0]?.dir ?? ""
  expect(await readFile(join(dir, "original-plan.html"), "utf8")).toContain("A dial with the moon")
  expect(await filesUnder(join(dir, "original"))).toContain("version-1-original-plan.html")
}, 60_000)

test("a result is shared as a dated picture and kept as a page", async () => {
  const [anna, ben] = [await person(ship), await person(ship)]
  const { task } = await planned(anna)
  await patchReadme(anna.ctx, task, { stage: "verify" })
  await draw(task, "verify", page("It ticks", "<section data-ql-proof></section>"))
  const ctx = inTask(anna, task.slug)
  const shared = unwrap(await verifyOrExportCmd(ctx, ["share"])) as Shared
  const opened = await openAs(ben.ctx, [shared.url])
  expect(opened).toMatchObject({ kind: "verify", opened: true })
  expect(await listTasks(ben.ctx, ben.repo)).toHaveLength(0)
  const kept = await readFile(join(ben.cwd, String(opened.file)), "utf8")
  expect(kept).toContain("Opened elsewhere it proves nothing.")
}, 60_000)

test("a factory's own page is shared like any other page", async () => {
  const [anna, ben] = [await person(ship), await person(ship)]
  const { task } = await reproduced(anna)
  await draw(task, "reproduce", page("The clock runs five minutes late"))
  const ctx = inTask(anna, task.slug)
  const shared = unwrap(await artifactCmd(ctx, ["share", "page-reproduce"])) as Shared
  const opened = await openAs(ben.ctx, [shared.url])
  expect(opened).toMatchObject({ kind: "stage", opened: true, artifact: "clock-is-off" })
}, 60_000)

test.skipIf(!chrome)(
  "a plan without a page is shared as its text and starts a task from it",
  async () => {
    const [anna, ben] = [await person(ship), await person(ship)]
    const { task, plan } = await sharedPlan(anna)
    await rm(join(task.dir, "artifacts/page-plan.html"))
    const shared = unwrap(await planCmd(plan, ["share"])) as Shared
    const online = ship.pageOf(shared.url)
    expect(online).toContain("The tide shows on the dial.")
    for (const kept of ["Please keep it quiet", "decision:", task.slug])
      expect(await everything(online)).not.toContain(kept)
    // The file holds what the link does, and nothing more.
    const out = join(anna.root, "plan.html")
    unwrap(await planCmd(plan, ["export", "--format", "html", "--out", out]))
    const file = await everything(await readFile(out, "utf8"))
    expect(file).toContain("The tide shows on the dial.")
    for (const kept of ["Please keep it quiet", "decision:", "Your request", task.slug, anna.cwd])
      expect(file).not.toContain(kept)
    await openAs(ben.ctx, [shared.url, "--as", "plan"])
    const [mine] = await listTasks(ben.ctx, ben.repo)
    if (!mine) throw new Error("No task")
    expect(await readFile(join(mine.dir, "original-plan.md"), "utf8")).toContain(
      "The tide shows on the dial.",
    )
    const brief = await planPayload(ben.ctx, mine)
    expect(brief.original_plan).toMatchObject({ from_someone_else: true })
    expect(JSON.stringify(brief.original_plan)).toContain("<qualitylayer-found-")
  },
  120_000,
)

test("a password is made up, printed once and asked for on opening", async () => {
  const [anna, ben] = [await person(ship), await person(ship)]
  await drawArtifact(anna, { "tide.html": page("Low water") })
  const shared = await share(anna.ctx, ["tide", "--project", "--password"])
  expect(shared.password).toMatch(/^[A-Za-z0-9]{6}(?:-[A-Za-z0-9]{6}){3}$/)
  const closed = await openSharedCmd(ben.ctx, [shared.url], stdin(""))
  expect(closed).toMatchObject({ ok: false, error: { reason: "password" } })
  const wrong = await openSharedCmd(ben.ctx, [shared.url, "--password-stdin"], stdin("guess-it\n"))
  expect(wrong).toMatchObject({ ok: false, error: { reason: "wrong_password" } })
  const right = await openAs(ben.ctx, [shared.url, "--password-stdin"], `${shared.password}\n`)
  expect(right).toMatchObject({ opened: true })
  const records = join(projectRuntimeDir(anna.ctx, anna.repo.id), "sharing.json")
  const kept = await readFile(records, "utf8")
  expect(kept).toContain("claim")
  expect(kept).not.toContain("screenshots.shipstatic.com")
  if (process.platform !== "win32") expect((await stat(records)).mode & 0o777).toBe(0o600)
}, 60_000)

test("a password the person piped in is not repeated", async () => {
  const anna = await person(ship)
  await drawArtifact(anna, { "tide.html": page("Low water") })
  const { artifactShareTarget } = await import("../../src/cli/commands/artifact-share.ts")
  const { shareTarget } = await import("../../src/cli/commands/share.ts")
  const { locateArtifact } = await import("../../src/cli/commands/artifact-shared.ts")
  const at = { repo: anna.repo, task: null } as Parameters<typeof locateArtifact>[1]
  const found = unwrap(await locateArtifact(anna.ctx, at, "tide", true))
  const target = await artifactShareTarget(anna.ctx, at, found)
  const shared = unwrap(
    await shareTarget(anna.ctx, target, { "password-stdin": true }, stdin("slack-water-9\n")),
  )
  expect(JSON.stringify(shared)).not.toContain("slack-water-9")
  expect((shared as { message: string }).message).toContain("and the password")
  expect([...ship.sites.values()].at(-1)?.password).toBe("slack-water-9")
}, 60_000)

test("a page that still names this computer or this work is not sent", async () => {
  const anna = await person(ship, { USER: "anna.tide7" })
  await anna.git("checkout", "-q", "-b", "feature/tide-dial")
  const hidden = encodeURIComponent(anna.cwd)
  const picture = Buffer.concat([Buffer.from(DOT, "base64"), Buffer.from(`${anna.cwd}/a.psd`)])
  for (const [name, files] of [
    ["branch", { "branch.html": page("See feature/tide-dial for more") }],
    ["user", { "user.html": page("Ask anna.tide7") }],
    ["address", { "address.html": page(`<a href="file://${hidden}">x</a>`) }],
    ["picture", { "picture/index.html": page("A"), "picture/a.png": picture }],
  ] as const) {
    await drawArtifact(anna, files)
    const refused = await artifactCmd(anna.ctx, ["share", name, "--project"])
    if (refused.ok) throw new Error(`${name} was shared`)
    expect(refused.error.message).toContain("Nothing left this computer")
    expect(refused.error.message).not.toContain(anna.cwd)
  }
  expect(ship.requests).toHaveLength(0)
  await drawArtifact(anna, { "fine.html": page("The feature of a tide dial, by Anna") })
  expect((await share(anna.ctx, ["fine", "--project"])).url).toContain("https://")
}, 60_000)

test("what looks like a key is not sent until the person says so", async () => {
  const anna = await person(ship)
  const key = `ghp_${"a1B2".repeat(8)}`
  await drawArtifact(anna, { "tide.html": page(`Token ${key}`) })
  const refused = await artifactCmd(anna.ctx, ["share", "tide", "--project"])
  if (refused.ok) throw new Error("It was shared")
  expect(refused.error.message).toContain("looks like a key")
  expect(refused.error.message).not.toContain(key)
  expect(ship.requests).toHaveLength(0)
  expect((await share(anna.ctx, ["tide", "--project", "--anyway"])).url).toContain("https://")
}, 60_000)

test("the exported HTML file opens like the link", async () => {
  const [anna, ben] = [await person(ship), await person(ship)]
  await drawArtifact(anna, { "tide.html": page("Slack water") })
  const out = join(anna.root, "tide.html")
  unwrap(
    await artifactCmd(anna.ctx, ["export", "tide", "--project", "--format", "html", "--out", out]),
  )
  const opened = await openAs(ben.ctx, [out])
  expect(opened).toMatchObject({ opened: true, version: 1 })
  expect(await readFile(join(ben.cwd, "docs/artifacts/tide-table.html"), "utf8")).toBe(
    page("Slack water"),
  )
  const plain = join(anna.root, "plain.html")
  await writeFile(plain, page("Any page"))
  expect(await openAs(ben.ctx, [plain])).toMatchObject({ kind: "page", artifact: "tide-table-2" })
}, 60_000)

test("a Plan and a result of one task are two files in the same folder", async () => {
  const anna = await person(ship)
  const { task } = await planned(anna)
  await draw(task, "plan", page("A dial"))
  await draw(task, "verify", page("It ticks", "<section data-ql-proof></section>"))
  const ctx = inTask(anna, task.slug)
  const names: string[] = []
  for (const command of [planCmd, verifyOrExportCmd]) {
    const { path } = unwrap(await command(ctx, ["export", "--format", "html"])) as { path: string }
    names.push(basename(path))
  }
  expect(names).toEqual(["add-a-version-flag-plan.html", "add-a-version-flag-review.html"])
}, 60_000)

const filesUnder = async (dir: string) =>
  (await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: dir, dot: true }))).sort()

/** Everything a page holds, its packed data included. */
async function everything(html: string): Promise<string> {
  const { page: shown, bundle } = unwrap(await readBundle(html))
  const files = [bundle?.files, bundle?.documents, bundle?.designs, bundle?.canvases].flatMap(
    (group) => group ?? [],
  )
  const texts = files.map(({ path, bytes }) => `${path}\n${new TextDecoder().decode(bytes)}`)
  const { files: _, documents, designs, canvases, ...rest } = bundle ?? {}
  return [shown, ...texts, JSON.stringify(rest)].join("\n")
}

const inTask = (w: World, slug: string): Ctx => ({
  ...w.ctx,
  env: {
    cwd: w.ctx.env.cwd,
    get: (name) => (name === "QUALITYLAYER_TASK" ? slug : w.ctx.env.get(name)),
  },
})

async function sharedPlan(w: World) {
  const { task } = await planned(w)
  await mkdir(join(task.dir, "artifacts"), { recursive: true })
  await writeFile(join(task.dir, "artifacts/dial.html"), page("The dial"))
  const file = join(task.dir, "01-plan.md")
  const text = await readFile(file, "utf8")
  const front = text.slice(0, text.indexOf("\n---\n") + 5)
  await writeFile(
    file,
    `${front}# Tide on the dial\n\n## Summary\n\nThe tide shows on the dial.\n\n<!-- ql:artifact artifacts/dial.html -->\n<!-- /ql:artifact -->\n\n## Your request\n\nPlease keep it quiet\n\n## Scope\n\nOne dial.\n`,
  )
  await draw(
    task,
    "plan",
    page("A dial with the tide", `<p data-ql-code="src/tide.ts">Kept in ${w.cwd}/src</p>`),
  )
  await addArtifactComment(w.ctx, task, "artifacts/page-plan.html", "Could it show the moon too?")
  return { task, plan: inTask(w, task.slug) }
}
