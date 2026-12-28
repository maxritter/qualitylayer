// The Artifacts place's routes against real repositories and a real handler: every project's lasting
// artifacts, personal artifacts and open tasks' drafts; a lasting artifact opened through the project artifact
// routes; its history; Keep; the fold at Review; and the guard of each. Nothing outside the artifact's own
// folder is ever read, and no route changes a lasting artifact except the fold.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdir, readFile, stat, symlink, writeFile } from "node:fs/promises"
import { delimiter, dirname, join } from "node:path"
import { anchorState } from "../../src/core/artifact/agent-context.ts"
import type {
  ArtifactsOverview,
  LastingArtifact,
  ProjectArtifacts,
} from "../../src/core/artifact/format.ts"
import { draftOnArtifact, type WriteTask } from "../../src/core/artifact/lasting-write.ts"
import { projectArtifactsRuntime } from "../../src/core/artifact/store.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import { registerProject, saveStage, type Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import type { Opener } from "../../src/server/open-file.ts"
import { createHandler } from "../../src/server/serve.ts"
import { Thumbs } from "../../src/server/thumbs.ts"
import { Hub } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { config, page, type Repo, type World, world } from "../helpers/lastingWorld.ts"

const TOKEN = "artifact-library-token-artifact-lib"
const PORT = 41981
const BASE = `http://127.0.0.1:${PORT}`
const ARTIFACTS = ".qualitylayer/artifacts"
const enc = encodeURIComponent

let w: World
let site: Repo
let tools: Repo
let handle: (request: Request) => Promise<Response>
const opened: string[][] = []
const opener: Opener = {
  platform: "darwin",
  run: async (argv) => {
    opened.push(argv)
    return 0
  },
}
let tasks: Record<string, Task> = {}
const idOf = (task: Task) => `${task.repoId}~${task.slug}`

async function call(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
  handler = handle,
) {
  const response = await handler(
    new Request(`${BASE}${path}`, {
      method: init.method ?? "GET",
      headers: {
        host: `127.0.0.1:${PORT}`,
        origin: BASE,
        "x-qualitylayer-token": TOKEN,
        ...init.headers,
      },
      ...(init.body !== undefined
        ? { body: typeof init.body === "string" ? init.body : JSON.stringify(init.body) }
        : {}),
    }),
  )
  const text = await response.text()
  let json: Record<string, unknown> = {}
  try {
    json = JSON.parse(text)
  } catch {
    // a plain refusal
  }
  return { status: response.status, json, text }
}

const writeTask = (task: Task): WriteTask => ({
  slug: task.slug,
  title: task.title,
  dir: task.dir,
  repoRoot: task.repoRoot,
  repoId: task.repoId,
  runtimeDir: task.runtimeDir,
})

const INDEX = page("Home", '<link rel="stylesheet" href="style.css"><button id="b">Go</button>')
const SETTINGS = page("Settings", '<link rel="stylesheet" href="style.css"><p>Settings</p>')
const ABOUT = page("About", "<p>About</p>")
const lastingDoc = (name: string, pageName: string) => `${ARTIFACTS}/${name}/${pageName}`
const overview = async () =>
  (await call("/api/artifacts")).json as unknown as ArtifactsOverview & { ok: boolean }
const projectOf = (o: ArtifactsOverview, repo: Repo): ProjectArtifacts => {
  const found = o.projects.find((p) => p.id === repo.ref.id)
  if (found === undefined) throw new Error("project not listed")
  return found
}
const lastingIn = (p: ProjectArtifacts, name: string) =>
  p.lasting.find((d) => d.name === name) as LastingArtifact

beforeAll(async () => {
  w = await world()
  site = await w.repo("site")
  tools = await w.repo("tools")
  await site.write({
    [`${ARTIFACTS}/app-model/artifact.json`]: config({
      title: "App Model",
      purpose: "Every screen.",
    }),
    [`${ARTIFACTS}/app-model/index.html`]: INDEX,
    [`${ARTIFACTS}/app-model/settings.html`]: SETTINGS,
    [`${ARTIFACTS}/app-model/about.html`]: ABOUT,
    [`${ARTIFACTS}/app-model/style.css`]: "body { color: black }\n",
    "artifacts/app/workflow/index.html": page("Workflow"),
    "artifacts/app/workflow/data.js": "window.flow = 1\n",
    [`${ARTIFACTS}/workflow/artifact.json`]: config({
      title: "Workflow",
      purpose: "The seven steps.",
      source: "artifacts/app/workflow",
      claudeDesign: "https://claude.ai/design/p/0d180a5e-120a-41b9-ba5d-50083dc6add8",
    }),
    [`${ARTIFACTS}/broken/artifact.json`]: "{nope",
    [`${ARTIFACTS}/broken/index.html`]: page("Broken"),
  })
  await site.commit("the App Model and the Workflow, kept")
  await mkdir(join(site.dir, "docs", "artifacts"), { recursive: true })
  await writeFile(join(site.dir, "docs", "artifacts", "old.html"), page("Old sketch"))
  await tools.write({
    [`${ARTIFACTS}/dashboard/artifact.json`]: config({
      title: "Dashboard",
      purpose: "The run list.",
    }),
    [`${ARTIFACTS}/dashboard/index.html`]: page("Dashboard"),
  })
  await tools.commit("the dashboard, kept")

  // Open tasks of site that draft on the App Model.
  const redo = await site.task("Redo settings")
  const rework = await site.task("Rework the app")
  const shipped = await site.task("Shipped redo")
  const archived = await site.task("Archived redo")
  const fresh = await site.task("Sketch something new")
  for (const [task, input] of [
    [redo, { artifact: "app-model", page: "settings" }],
    [rework, { artifact: "app-model" }],
    [shipped, { artifact: "app-model", page: "about" }],
    [archived, { artifact: "app-model", page: "about" }],
  ] as const) {
    const made = await draftOnArtifact(writeTask(task), input)
    if (!made.ok) throw new Error(made.error.message)
  }
  await writeFile(
    join(redo.dir, "artifacts", "app-model-settings", "settings.html"),
    page("Settings, redone", '<link rel="stylesheet" href="style.css"><p>Redone</p>'),
  )
  await writeFile(
    join(rework.dir, "artifacts", "app-model", "settings.html"),
    page("Settings, reworked", '<link rel="stylesheet" href="style.css"><p>Reworked</p>'),
  )
  await writeFile(join(rework.dir, "artifacts", "app-model", "about.html"), page("About, reworked"))
  await mkdir(join(fresh.dir, "artifacts", "sketch"), { recursive: true })
  await writeFile(join(fresh.dir, "artifacts", "sketch", "index.html"), page("Sketch"))
  await saveStage(site.ctx, shipped, "shipped")
  await setArchived(site.ctx, archived, true)

  // A task of tools that drafts on the App Model of site (an artifact tools lists under its own).
  const use = await tools.task("Use the App Model")
  const cross = await draftOnArtifact(
    writeTask(use),
    { artifact: "app-model", page: "about" },
    { root: site.dir, project: site.ref.id },
  )
  if (!cross.ok) throw new Error(cross.error.message)
  await writeFile(join(use.dir, "artifacts", "app-model-about", "about.html"), page("About, used"))
  tasks = { redo, rework, shipped, archived, fresh, use }

  handle = createHandler(admitted(site.ctx), { port: PORT, token: TOKEN }, new Hub(), { opener })
  await call(`/api/projects/look/${enc(tools.ref.id)}`, {
    method: "PUT",
    body: { artifacts: [`${site.ref.id}:workflow`] },
  })
}, 120_000)

afterAll(async () => {
  await w?.cleanup()
})

test("retired Claude artifact routes are absent without tools or state writes", async () => {
  const marker = join(w.root, "ocd-route-calls")
  const executable = fakeExecutable(
    w.root,
    "open-claude-design",
    `
import {appendFileSync} from "node:fs";
appendFileSync(${JSON.stringify(marker)}, "called\\n");
console.log(process.argv[2]==="--version" ? "1.8.0" : JSON.stringify({threads:[]}));
`,
  )
  const ctx = realCtx({
    cwd: site.dir,
    env: {
      HOME: join(w.root, "home"),
      QUALITYLAYER_HOME: w.home,
      PATH: [dirname(executable), "/usr/bin", "/bin"].join(delimiter),
    },
  })
  const local = createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub())
  const configPath = join(site.dir, ARTIFACTS, "workflow/artifact.json")
  const saved = await readFile(configPath, "utf8")
  const state = join(projectArtifactsRuntime(ctx, site.ref.id), "claude-published.json")
  await mkdir(dirname(state), { recursive: true })
  const historical = '{"v":1,"pages":{}}\n'
  await writeFile(state, historical)
  const query = `?project=${enc(site.ref.id)}&name=workflow`
  for (const request of [
    { path: `/api/artifacts/claude${query}`, init: {} },
    {
      path: "/api/artifacts/claude",
      init: { method: "POST", body: { project: site.ref.id, name: "workflow", action: "publish" } },
    },
    {
      path: "/api/artifacts/claude",
      init: { method: "POST", body: { project: site.ref.id, name: "workflow", action: "update" } },
    },
    { path: `/api/artifacts/claude/comments${query}`, init: {} },
  ])
    expect((await call(request.path, request.init, local)).status).toBe(404)
  expect(
    (
      await call(
        `/api/artifacts/claude${query}`,
        { headers: { "x-qualitylayer-token": "" } },
        local,
      )
    ).status,
  ).toBe(401)
  expect(
    (
      await call(
        `/api/artifacts/claude${query}`,
        { headers: { origin: "http://evil.example" } },
        local,
      )
    ).status,
  ).toBe(403)
  await expect(stat(marker)).rejects.toThrow(/ENOENT/)
  expect(await readFile(configPath, "utf8")).toBe(saved)
  expect(await readFile(state, "utf8")).toBe(historical)
})

test("local artifact anchors distinguish existing and missing sections", () => {
  const html = page("Home", '<section id="hero"><h1>Home</h1></section>')
  expect(anchorState(html, { spot: { section: "hero" } })).toBe("ok")
  expect(anchorState(html, { spot: { section: "pricing" } })).toBe("missing")
  expect(anchorState(html, {})).toBe("ok")
  expect(anchorState(html, { spot: {} })).toBe("ok")
})

describe("GET /api/artifacts", () => {
  test("lists every project's lasting artifacts with their pages, link and last change", async () => {
    const o = await overview()
    expect(o.ok).toBe(true)
    expect(o.projects.map((p) => p.id).sort()).toEqual([site.ref.id, tools.ref.id].sort())
    const mine = projectOf(o, site)
    expect(mine.lasting.map((d) => d.name)).toEqual(["app-model", "broken", "workflow"])
    const model = lastingIn(mine, "app-model")
    expect(model).toMatchObject({
      title: "App Model",
      purpose: "Every screen.",
      entry: "index.html",
      folder: `${ARTIFACTS}/app-model`,
      thumb: null,
      lastChange: { subject: "the App Model and the Workflow, kept" },
    })
    expect(model.pages.map((p) => [p.file, p.page, p.title, p.thumb])).toEqual([
      [lastingDoc("app-model", "index.html"), "index.html", "Home", null],
      [lastingDoc("app-model", "about.html"), "about.html", "About", null],
      [lastingDoc("app-model", "settings.html"), "settings.html", "Settings", null],
    ])
    expect(model.lastChange?.at).toBeGreaterThan(1_700_000_000_000)
    expect(model.updated).toBeGreaterThan(0)
    // The Workflow keeps its files elsewhere in the repository and links to Claude Design.
    const flow = lastingIn(mine, "workflow")
    expect(flow.folder).toBe("artifacts/app/workflow")
    expect(flow.claudeDesign).toBe(
      "https://claude.ai/design/p/0d180a5e-120a-41b9-ba5d-50083dc6add8",
    )
    expect(flow.pages.map((p) => p.file)).toEqual([lastingDoc("workflow", "index.html")])
    // An artifact that does not read is listed with its reason, among the others.
    expect(mine.lasting.find((d) => d.name === "broken")).toMatchObject({
      broken: true,
      reason: expect.stringContaining("not valid JSON"),
    })
  })

  test("says which open tasks change an artifact and which pages, wherever the task is", async () => {
    const mine = projectOf(await overview(), site)
    const changing = lastingIn(mine, "app-model").changing
    const byTask = Object.fromEntries(changing.map((c) => [c.task.title, c]))
    expect(Object.keys(byTask).sort()).toEqual([
      "Redo settings",
      "Rework the app",
      "Use the App Model",
    ])
    expect(byTask["Redo settings"]).toMatchObject({
      draft: "app-model-settings",
      file: "artifacts/app-model-settings/settings.html",
      pages: ["settings.html"],
      task: { id: idOf(tasks.redo as Task), step: "plan" },
    })
    expect(byTask["Rework the app"]?.pages).toEqual(["about.html", "settings.html"])
    // A task of another project that drafts on this artifact counts too.
    expect(byTask["Use the App Model"]).toMatchObject({
      pages: ["about.html"],
      task: { id: idOf(tasks.use as Task) },
    })
    for (const c of changing) expect(["you", "work", "quiet", "stop"]).toContain(c.task.state)
    // An artifact nobody drafts on is calm.
    expect(lastingIn(mine, "workflow").changing).toEqual([])
  })

  test("lists the drafts of open tasks only, and the personal artifacts as they are", async () => {
    const o = await overview()
    const mine = projectOf(o, site)
    expect(mine.drafts.map((d) => [d.task.title, d.name]).sort()).toEqual([
      ["Redo settings", "app-model-settings"],
      ["Rework the app", "app-model"],
      ["Sketch something new", "sketch"],
    ])
    const redo = mine.drafts.find((d) => d.name === "app-model-settings")
    expect(redo).toMatchObject({
      file: "artifacts/app-model-settings/settings.html",
      title: "Settings, redone",
      draftOn: { artifact: "app-model", project: site.ref.id, page: "settings.html" },
    })
    expect(mine.drafts.find((d) => d.name === "sketch")?.draftOn).toBeUndefined()
    // Shipped and archived tasks' drafts are left out.
    const titles = mine.drafts.map((d) => d.task.title)
    expect(titles).not.toContain("Shipped redo")
    expect(titles).not.toContain("Archived redo")
    expect(mine.personal.map((d) => [d.file, d.title])).toEqual([
      ["docs/artifacts/old.html", "Old sketch"],
    ])
    const theirs = projectOf(o, tools)
    expect(theirs.lasting.map((d) => d.name)).toEqual(["dashboard"])
    expect(theirs.drafts.map((d) => d.name)).toEqual(["app-model-about"])
    expect(theirs.personal).toEqual([])
  })

  test("a project lists another's artifact under its own, and the owner says where it is shown", async () => {
    const o = await overview()
    const theirs = projectOf(o, tools)
    expect(theirs.also.map((a) => [a.project, a.artifact.name])).toEqual([
      [site.ref.id, "workflow"],
    ])
    expect(lastingIn(projectOf(o, site), "workflow").alsoIn).toEqual([tools.ref.id])
    expect(lastingIn(projectOf(o, site), "app-model").alsoIn).toEqual([])
  })

  test("a project with none lists none", async () => {
    const none = await w.repo("empty")
    await none.task("Nothing yet")
    const mine = projectOf(await overview(), none)
    expect(mine).toMatchObject({ lasting: [], also: [], personal: [], drafts: [] })
  })

  test("follows the guard of every App call", async () => {
    expect((await call("/api/artifacts", { headers: { "x-qualitylayer-token": "" } })).status).toBe(
      401,
    )
    expect(
      (await call("/api/artifacts", { headers: { origin: "http://evil.example" } })).status,
    ).toBe(403)
    expect((await call("/api/artifacts", { headers: { host: "evil.example" } })).status).toBe(403)
    expect(
      (await call("/api/artifacts", { method: "POST", body: {} })).status,
    ).toBeGreaterThanOrEqual(400)
  })
})

describe("a lasting artifact through the project's artifact routes", () => {
  const project = () => `/api/projects/${enc(site.ref.id)}/artifacts`
  const file = (name: string, pageName: string) => enc(lastingDoc(name, pageName))

  test("each page is handed out packed, with the policy first, whatever folder the files are in", async () => {
    for (const [name, pageName, text] of [
      ["app-model", "index.html", "Go"],
      ["app-model", "settings.html", "Settings"],
      ["workflow", "index.html", "Workflow"],
    ] as const) {
      const served = await call(`${project()}/${file(name, pageName)}`)
      expect(served.status, `${name}/${pageName}`).toBe(200)
      const html = served.json.html as string
      expect(html).toContain("Content-Security-Policy")
      expect(html).toContain(text)
      expect(html).not.toContain('href="style.css"')
    }
  })

  test("source and history can be read; only its own pages take a write, never a delete", async () => {
    const source = await call(`${project()}/${file("app-model", "about.html")}/source`)
    expect(source.status).toBe(200)
    expect(source.json.html).toBe(ABOUT)
    expect(source.json.revision).toMatch(/^[0-9a-f]{64}$/)
    const history = await call(`${project()}/${file("app-model", "about.html")}/history`)
    expect(history.json).toMatchObject({ ok: true, revisions: [{ title: "About" }] })
    const linked = await call(`${project()}/${file("workflow", "index.html")}/source`)
    for (const [name, page, action, revision, why] of [
      ["app-model", "about.html", "delete", source.json.revision, "in the Library"],
      ["workflow", "index.html", "write", linked.json.revision, "fold the draft in"],
    ] as const) {
      const refused = await call(`${project()}/${file(name, page)}/workspace`, {
        method: "POST",
        body: { action, html: ABOUT, expected: revision },
      })
      expect(refused.status).toBe(400)
      expect(refused.text).toContain(why)
    }
    expect(await readFile(join(site.dir, ARTIFACTS, "app-model", "about.html"), "utf8")).toBe(ABOUT)
  })

  test("a project artifact takes no comment; opening starts the opener", async () => {
    // Standalone artifact feedback is retired: the project's artifact takes no comment.
    const commented = await call(`${project()}/${file("app-model", "index.html")}/comments`, {
      method: "POST",
      body: { remark: "Bigger button", spot: { x: 10, y: 20, page: "index.html" } },
    })
    expect(commented.status).toBeGreaterThanOrEqual(400)
    const open = await call(`${project()}/${file("workflow", "index.html")}/open`, {
      method: "POST",
      body: { how: "reveal" },
    })
    expect(open.status).toBe(200)
    expect(opened.at(-1)?.at(-1)).toBe(join(site.dir, "artifacts", "app", "workflow", "index.html"))
    // A picture that was not drawn is not there.
    expect(
      (await call(`${project()}/${file("app-model", "index.html")}/thumb?k=${"0".repeat(20)}`))
        .status,
    ).toBe(404)
  })

  test("refuses an artifact that is not there, not a lasting artifact, another home's, or broken", async () => {
    for (const bad of [
      lastingDoc("ghost", "index.html"),
      lastingDoc("app-model", "ghost.html"),
      lastingDoc("app-model", "style.css"),
      lastingDoc("app-model", "../../README.md"),
      lastingDoc("broken", "index.html"),
      `${ARTIFACTS}/index.html`,
      "/etc/passwd",
      ".qualitylayer/other/app-model/index.html",
    ]) {
      const refused = await call(`${project()}/${enc(bad)}`)
      expect(refused.status, bad).toBeGreaterThanOrEqual(400)
      expect(refused.text, bad).not.toContain("root:")
    }
    expect((await call(`${project()}/${file("broken", "index.html")}`)).text).toContain(
      "not valid JSON",
    )
    // A task's routes do not open a project's lasting artifact.
    const ofTask = await call(
      `/api/tasks/${enc(idOf(tasks.redo as Task))}/artifacts/${file("app-model", "index.html")}`,
    )
    expect(ofTask.status).toBe(400)
    // Another project's id does not find this project's artifact.
    expect(
      (
        await call(
          `/api/projects/${enc(tools.ref.id)}/artifacts/${file("app-model", "index.html")}`,
        )
      ).status,
    ).toBeGreaterThanOrEqual(400)
  })

  test("an artifact.json whose source leaves the repository, or is a link, serves nothing outside", async () => {
    await mkdir(join(w.root, "elsewhere"), { recursive: true })
    await writeFile(join(w.root, "elsewhere", "index.html"), page("SECRET"))
    await symlink(join(w.root, "elsewhere"), join(site.dir, "link-out"))
    for (const [name, source] of [
      ["climbs", "../elsewhere"],
      ["linked", "link-out"],
      ["absolute", join(w.root, "elsewhere")],
    ] as const) {
      await site.write({ [`${ARTIFACTS}/${name}/artifact.json`]: config({ source }) })
      const served = await call(`${project()}/${file(name, "index.html")}`)
      expect(served.status, name).toBeGreaterThanOrEqual(400)
      expect(served.text, name).not.toContain("SECRET")
      const listed = projectOf(await overview(), site).lasting.find((d) => d.name === name)
      expect(listed).toMatchObject({ broken: true })
    }
  })
})

describe("GET /api/projects/<id>/artifacts/<name>/lasting", () => {
  const lookup = (repo: Repo, name: string) =>
    call(`/api/projects/${enc(repo.ref.id)}/artifacts/${enc(name)}/lasting`)

  test("reads one artifact as the overview lists it: its pages, the tasks changing it and the projects listing it", async () => {
    const listed = lastingIn(projectOf(await overview(), site), "app-model")
    const one = await lookup(site, "app-model")
    expect(one.status).toBe(200)
    expect(one.json.project).toEqual({ id: site.ref.id, name: "site" })
    expect(one.json.artifact).toEqual(JSON.parse(JSON.stringify(listed)))
    // The cross-project draft is found by the lookup too.
    expect((one.json.artifact as LastingArtifact).changing.length).toBeGreaterThan(1)
    const flow = await lookup(site, "workflow")
    expect((flow.json.artifact as LastingArtifact).alsoIn).toEqual([tools.ref.id])
  })

  test("a broken artifact says why, and an unknown or badly named one is refused", async () => {
    expect((await lookup(site, "broken")).json.artifact).toMatchObject({
      name: "broken",
      broken: true,
    })
    expect((await lookup(site, "nothing-here")).status).toBe(404)
    expect((await lookup(site, "Not A Name")).status).toBe(404)
    expect(
      (await call(`/api/projects/${enc("no-such-project")}/artifacts/app-model/lasting`)).status,
    ).toBe(404)
  })
})

describe("GET /api/projects/<id>/artifacts/<name>/history", () => {
  const history = (name: string, project = site.ref.id, headers?: Record<string, string>) =>
    call(`/api/projects/${enc(project)}/artifacts/${name}/history`, headers ? { headers } : {})

  test("lists the artifact's commits, newest first", async () => {
    const answer = await history("app-model")
    expect(answer.status).toBe(200)
    expect(answer.json.truncated).toBe(false)
    expect((answer.json.entries as { subject: string }[]).map((e) => e.subject)).toEqual([
      "the App Model and the Workflow, kept",
    ])
  })

  test("refuses a project, an artifact or a name that is not there", async () => {
    expect((await history("app-model", "ghost")).status).toBe(404)
    expect((await history("ghost")).status).toBe(404)
    expect((await history("broken")).status).toBe(404)
    expect((await history("App_Model")).status).toBeGreaterThanOrEqual(400)
  })

  test("follows the guard", async () => {
    expect((await history("app-model", site.ref.id, { "x-qualitylayer-token": "" })).status).toBe(
      401,
    )
    expect(
      (await history("app-model", site.ref.id, { origin: "http://evil.example" })).status,
    ).toBe(403)
  })
})

describe("Keep as a lasting artifact", () => {
  const keep = (body: unknown, project = site.ref.id, headers?: Record<string, string>) =>
    call(`/api/projects/${enc(project)}/artifacts/keep`, {
      method: "POST",
      body,
      ...(headers ? { headers } : {}),
    })
  const input = (extra: Record<string, unknown> = {}) => ({
    name: "sketch",
    title: "Sketch",
    purpose: "A sketch.",
    where: "repository",
    from: { task: idOf(tasks.fresh as Task), draft: "sketch" },
    ...extra,
  })

  test("a task's draft goes to the repository and appears in the list", async () => {
    const kept = await keep(input())
    expect(kept.status).toBe(200)
    expect(kept.json).toMatchObject({
      ok: true,
      name: "sketch",
      where: "repository",
      path: `${ARTIFACTS}/sketch`,
    })
    expect(
      JSON.parse(await readFile(join(site.dir, ARTIFACTS, "sketch", "artifact.json"), "utf8")),
    ).toMatchObject({
      v: 1,
      title: "Sketch",
      purpose: "A sketch.",
      entry: "index.html",
    })
    expect(lastingIn(projectOf(await overview(), site), "sketch")).toMatchObject({
      title: "Sketch",
      lastChange: null,
    })
    const served = await call(
      `/api/projects/${enc(site.ref.id)}/artifacts/${enc(lastingDoc("sketch", "index.html"))}`,
    )
    expect(served.status).toBe(200)
  })

  test("an existing name is refused; a personal artifact and the Mac both work", async () => {
    const again = await keep(input())
    expect(again.status).toBe(400)
    expect(again.text).toContain("already exists")
    const personal = await keep(input({ name: "old", title: "Old", from: { personal: "old" } }))
    expect(personal.status).toBe(200)
    expect(await readFile(join(site.dir, ARTIFACTS, "old", "index.html"), "utf8")).toContain(
      "Old sketch",
    )
    const mac = await keep(input({ name: "sketch-mac", where: "mac" }))
    expect(mac.status).toBe(200)
    expect(mac.json).toMatchObject({ where: "mac", path: "docs/artifacts/sketch-mac" })
    expect(projectOf(await overview(), site).personal.map((d) => d.name)).toContain("sketch-mac")
    expect(
      (await keep(input({ name: "old-2", where: "mac", from: { personal: "old" } }))).status,
    ).toBe(400)
  })

  test("refuses what is not a proper request", async () => {
    const task = idOf(tasks.fresh as Task)
    for (const bad of [
      {},
      input({ name: "Bad Name" }),
      input({ title: "" }),
      input({ where: "cloud" }),
      input({ claudeDesign: "http://claude.ai/d" }),
      input({ claudeDesign: 7 }),
      input({ from: undefined }),
      input({ from: "sketch" }),
      input({ from: { task, draft: "../x" } }),
      input({ from: { task, draft: "ghost" } }),
      input({ from: { personal: "ghost" } }),
      input({ from: { task: idOf(tasks.use as Task), draft: "app-model-about" } }),
      input({ from: { task: `${site.ref.id}~nope`, draft: "sketch" } }),
      input({ from: { task: idOf(tasks.archived as Task), draft: "app-model-about" } }),
    ]) {
      const refused = await keep({ ...bad, name: (bad as { name?: string }).name ?? "fine-name" })
      expect(refused.status, JSON.stringify(bad)).toBeGreaterThanOrEqual(400)
    }
    expect((await keep(input(), "ghost")).status).toBe(404)
    expect((await call("/api/projects/look")).status).toBe(200)
    await expect(
      readFile(join(site.dir, ARTIFACTS, "fine-name", "artifact.json")),
    ).rejects.toThrow()
  })

  test("follows the guard", async () => {
    expect(
      (await keep(input({ name: "g1" }), site.ref.id, { "x-qualitylayer-token": "" })).status,
    ).toBe(401)
    expect(
      (await keep(input({ name: "g2" }), site.ref.id, { origin: "http://evil.example" })).status,
    ).toBe(403)
    expect(
      (await keep(input({ name: "g3" }), site.ref.id, { "sec-fetch-site": "cross-site" })).status,
    ).toBe(403)
    await expect(readFile(join(site.dir, ARTIFACTS, "g1", "artifact.json"))).rejects.toThrow()
  })
})

describe("PUT /api/projects/look/<id> with artifacts", () => {
  const put = (id: string, body: unknown) =>
    call(`/api/projects/look/${enc(id)}`, { method: "PUT", body })

  test("accepts artifacts of other projects and answers the looks", async () => {
    const set = await put(tools.ref.id, {
      artifacts: [`${site.ref.id}:app-model`, `${site.ref.id}:workflow`],
    })
    expect(set.status).toBe(200)
    expect(
      (set.json.projects as Record<string, { artifacts: string[] }>)[tools.ref.id]?.artifacts,
    ).toEqual([`${site.ref.id}:app-model`, `${site.ref.id}:workflow`])
    expect(projectOf(await overview(), tools).also.map((a) => a.artifact.name)).toEqual([
      "app-model",
      "workflow",
    ])
    const cleared = await put(tools.ref.id, { artifacts: null })
    expect(cleared.status).toBe(200)
    expect(projectOf(await overview(), tools).also).toEqual([])
  })

  test("refuses what is not a list of other projects' artifacts", async () => {
    for (const bad of [
      { artifacts: "x" },
      { artifacts: [3] },
      { artifacts: ["app-model"] },
      { artifacts: [`${tools.ref.id}:app-model`] },
      { artifacts: ["ghost:app-model"] },
    ])
      expect((await put(tools.ref.id, bad)).status, JSON.stringify(bad)).toBe(400)
    expect(
      (
        await call(`/api/projects/look/${enc(tools.ref.id)}`, {
          method: "PUT",
          body: { artifacts: [] },
          headers: { "x-qualitylayer-token": "" },
        })
      ).status,
    ).toBe(401)
  })
})

/** Pictures that count as drawn: the key a drawn picture would have, with no browser. */
class DrawnThumbs extends Thumbs {
  override lookup(_repoId: string, path: string, mtime: number, size: number): string | null {
    return this.key(path, mtime, size)
  }
}

// A home and task folders written by an App that still shared: the old files stay where they are and
// everything local reads as before. Nothing here deletes a folder or a key.
describe("data from before the local-first App", () => {
  let old: World
  let repo: Repo
  const file = `${ARTIFACTS}/shared-model/index.html`

  beforeAll(async () => {
    old = await world()
    repo = await old.repo("shared-overview")
    await registerProject(repo.ctx, repo.ref)
    await repo.write({
      [`${ARTIFACTS}/shared-model/artifact.json`]: config({ title: "Shared model" }),
      [file]: page("Shared model"),
      [`${ARTIFACTS}/shared-model/settings.html`]: page("Settings"),
    })
  }, 120_000)
  afterAll(async () => {
    await old?.cleanup()
  })

  const get = async (path: string, thumbs?: Thumbs) => {
    const handler = createHandler(
      admitted(repo.ctx),
      { port: PORT, token: TOKEN },
      new Hub(),
      thumbs !== undefined ? { thumbs } : {},
    )
    const response = await handler(
      new Request(`${BASE}${path}`, {
        headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
      }),
    )
    return { status: response.status, json: (await response.json()) as Record<string, unknown> }
  }

  test("an old share registry and a shared-artifacts folder change nothing, and both stay", async () => {
    const runtime = projectArtifactsRuntime(repo.ctx, repo.ref.id)
    const registry = join(runtime, "artifact-team.json")
    const mirror = join(runtime, "shared-artifacts", "remote-1", "v1", "index.html")
    const rows = [
      {
        address: { scope: "project", id: repo.ref.id, file },
        remoteId: "remote-1",
        teamId: "team-1",
        ownerToken: "owner-token",
        group: null,
        version: 3,
      },
    ]
    await mkdir(dirname(mirror), { recursive: true })
    await writeFile(registry, `${JSON.stringify(rows)}\n`)
    await writeFile(mirror, page("A teammate's copy"))
    const seen = await get("/api/artifacts", new DrawnThumbs(repo.ctx, () => null))
    expect(seen.status).toBe(200)
    const overview = seen.json as unknown as ArtifactsOverview
    const mine = overview.projects[0]?.lasting.find((entry) => entry.name === "shared-model")
    expect(mine && "thumb" in mine && mine.thumb).toMatch(/^[0-9a-f]{20}$/)
    expect(overview).not.toHaveProperty("shared")
    expect(await readFile(registry, "utf8")).toBe(`${JSON.stringify(rows)}\n`)
    expect(await readFile(mirror, "utf8")).toBe(page("A teammate's copy"))
  })

  test("a task with the old team and link files still lists and opens, and keeps them", async () => {
    const task = await repo.task("Old shared task")
    const old = {
      "team-sync.json": JSON.stringify({ shared: true, remote: "r-1", seq: 4, pushed: 9 }),
      "team-owner-token": "owner-token",
      "team-link.json": JSON.stringify({ id: "l-1", url: "https://example.invalid/s/l-1" }),
      "team-pulled.json": JSON.stringify({ seen: ["c-1"] }),
      "team-push.pending": "",
    }
    for (const [name, text] of Object.entries(old))
      await writeFile(join(task.runtimeDir, name), text)
    const listed = await get("/api/tasks")
    expect(listed.status).toBe(200)
    const rows = listed.json.tasks as { id: string }[]
    expect(rows.map((row) => row.id)).toContain(idOf(task))
    const opened = await get(`/api/tasks/${enc(idOf(task))}`)
    expect(opened.status).toBe(200)
    expect(opened.json).not.toHaveProperty("team")
    expect(opened.json).not.toHaveProperty("asks")
    for (const [name, text] of Object.entries(old))
      expect(await readFile(join(task.runtimeDir, name), "utf8")).toBe(text)
  })
})
