// The App's routes for an artifact that is a folder, against a real task and project: it lists once with
// its pages, a page is handed out packed with the no-network policy first and the bridge last, a name
// that climbs out, an absolute path or a link out is refused, comments and pictures are per page, and
// the workspace edits the files inside.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { cpSync, mkdirSync, symlinkSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { ARTIFACT_FOLDER_MAX_FILES } from "../../src/core/artifact/format.ts"
import { clearPackCache } from "../../src/core/artifact/pack.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { ARTIFACT_PAGE_CSP } from "../../src/server/artifact-bridge.ts"
import type { Opener } from "../../src/server/open-file.ts"
import { findChrome } from "../../src/server/render.ts"
import { Thumbs } from "../../src/server/thumbs.ts"
import { classify } from "../../src/server/watch.ts"
import { admitted } from "../helpers/admission.ts"
import { runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41997
const BASE = `http://127.0.0.1:${PORT}`
const FIXTURE = join(import.meta.dir, "..", "fixtures", "artifacts", "two-pages")

let repo: TmpRepo
let ctx: Ctx
let handle: (request: Request) => Promise<Response>
let taskId = ""
let projectId = ""
let dir = ""
const opener: Opener = { platform: "darwin", run: async () => 0 }

async function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const response = await handle(
    new Request(`${BASE}${path}`, {
      method: init.method ?? "GET",
      headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    }),
  )
  const type = response.headers.get("content-type") ?? ""
  return {
    status: response.status,
    response,
    json: type.includes("json") ? ((await response.json()) as Record<string, unknown>) : {},
  }
}

const enc = encodeURIComponent
const taskArtifact = (file: string, rest = "") =>
  `/api/tasks/${enc(taskId)}/artifacts/${enc(file)}${rest}`
const projectArtifact = (file: string, rest = "") =>
  `/api/projects/${enc(projectId)}/artifacts/${enc(file)}${rest}`

type Listed = {
  file: string
  name: string
  title: string
  comments: number
  thumb: string | null
  pages?: { file: string; page: string; title: string; thumb: string | null }[]
}
const listTask = async () =>
  (await call(`/api/tasks/${enc(taskId)}/artifacts`)).json.task as Listed[]

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  const trace = await runAgent(repo, "add a settings page", { stopAt: "plan", ui: true })
  dir = taskFolder(repo.repo, trace.taskSlug)
  mkdirSync(join(dir, "artifacts"), { recursive: true })
  mkdirSync(join(repo.repo, "docs", "artifacts"), { recursive: true })
  cpSync(FIXTURE, join(dir, "artifacts", "two-pages"), { recursive: true })
  cpSync(join(FIXTURE, "..", "modules"), join(dir, "artifacts", "modules"), { recursive: true })
  cpSync(FIXTURE, join(repo.repo, "docs", "artifacts", "app"), { recursive: true })
  await writeFile(join(repo.repo, "outside.html"), "<p>SECRET-OUTSIDE</p>")
  mkdirSync(join(repo.root, "elsewhere"))
  await writeFile(join(repo.root, "elsewhere", "index.html"), "<p>SECRET-ELSEWHERE</p>")
  symlinkSync(join(repo.root, "elsewhere"), join(dir, "artifacts", "linked"))
  symlinkSync(join(repo.repo, "outside.html"), join(dir, "artifacts", "two-pages", "evil.html"))
  ctx = realCtx({ env: { ...repo.env, QUALITYLAYER_CHROME: "none" }, cwd: repo.repo })
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  handle = signedIn(
    createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub(), { opener }),
    TOKEN,
  )
  const tasks = (await call("/api/tasks")).json.tasks as { id: string; slug: string }[]
  taskId = tasks.find((t) => t.slug === trace.taskSlug)?.id ?? ""
  projectId = taskId.split("~")[0] ?? ""
}, 120_000)

afterAll(() => repo?.cleanup())

describe("the list", () => {
  test("a folder artifact lists once, with its pages, the entry first", async () => {
    const own = await listTask()
    const folders = own.filter((d) => d.name === "two-pages")
    expect(folders).toHaveLength(1)
    expect(folders[0]).toMatchObject({
      file: "artifacts/two-pages/index.html",
      title: "Two pages",
      pages: [
        { file: "artifacts/two-pages/index.html", page: "index.html", title: "Two pages" },
        {
          file: "artifacts/two-pages/settings.html",
          page: "settings.html",
          title: "Settings page",
        },
      ],
    })
    // The folder that is a link out is not an artifact; a page that is a link is not one of its pages.
    expect(own.map((d) => d.name)).not.toContain("linked")
    expect(folders[0]?.pages?.map((p) => p.page)).not.toContain("evil.html")
    const project = (await call(`/api/projects/${enc(projectId)}/artifacts`)).json
      .artifacts as Listed[]
    expect(project.map((d) => [d.file, d.pages?.length])).toEqual([
      ["docs/artifacts/app/index.html", 2],
    ])
  })
})

describe("a page of a folder artifact", () => {
  test("is packed, with the no-network policy first and the bridge last, never a page", async () => {
    const served = await call(taskArtifact("artifacts/two-pages/index.html"))
    expect(served.status).toBe(200)
    expect(served.response.headers.get("content-type")).toContain("application/json")
    const html = served.json.html as string
    expect(
      html.startsWith(
        `<!doctype html><meta http-equiv="Content-Security-Policy" content="${ARTIFACT_PAGE_CSP}"><script data-ql>(function () {`,
      ),
    ).toBe(true)
    expect(html).toContain('React.createElement("button"')
    expect(html).toContain("createRoot")
    expect(html).toContain("sessionStorage")
    expect(html).not.toContain("unpkg")
    expect(html).not.toContain('src="style.css"')
    expect(html.indexOf('kind: "page"')).toBeGreaterThan(html.indexOf("data-screen-label"))
    expect(html.lastIndexOf("<script>")).toBeGreaterThan(html.indexOf("data-screen-label"))
    expect(html).toContain('<!-- ql:pack left out "../outside.js"')
    const second = await call(taskArtifact("artifacts/two-pages/settings.html"))
    expect(second.status).toBe(200)
    expect(second.json.html as string).toContain("Back to the counter")
    expect(second.json.html as string).not.toContain("createRoot")
    const project = await call(projectArtifact("docs/artifacts/app/index.html"))
    expect(project.status).toBe(200)
    expect(project.json.html as string).toContain('React.createElement("button"')
  })

  test("an artifact of ES modules is bundled with its imports, JSX and React from the program", async () => {
    const served = await call(taskArtifact("artifacts/modules/index.html"))
    expect(served.status).toBe(200)
    const html = served.json.html as string
    expect(html).not.toContain('from "./')
    expect(html).not.toContain("./util/greet.js")
    expect(html).toContain("hello ")
    expect(html).toContain('"world"')
    expect(html).toContain("React.createElement")
    expect(html).toContain("createRoot")
    expect(html).not.toContain(repo.root)
    expect((await listTask()).find((d) => d.name === "modules")?.pages).toHaveLength(1)
  })

  test("is packed again when a file of the folder changes", async () => {
    const path = join(dir, "artifacts", "two-pages", "style.css")
    const before = (await call(taskArtifact("artifacts/two-pages/index.html"))).json.html as string
    await writeFile(path, `${await Bun.file(path).text()}\n.fresh { color: rgb(1, 2, 3) }\n`)
    const after = (await call(taskArtifact("artifacts/two-pages/index.html"))).json.html as string
    expect(before).not.toContain("rgb(1, 2, 3)")
    expect(after).toContain("rgb(1, 2, 3)")
    clearPackCache()
  })

  test("a name that climbs out, an absolute path, a link out and another kind of file are refused", async () => {
    for (const file of [
      "artifacts/two-pages/../../secret.html",
      "artifacts/two-pages/../index.html",
      "artifacts/../two-pages/index.html",
      "artifacts/two-pages/sub/index.html",
      "artifacts/two-pages/style.css",
      "artifacts/two-pages/app.jsx",
      "artifacts/two-pages/.hidden.html",
      "/artifacts/two-pages/index.html",
      "/etc/passwd",
      "docs/artifacts/app/index.html",
    ]) {
      const refused = await call(taskArtifact(file))
      expect(refused.status, file).toBeGreaterThanOrEqual(400)
      expect(JSON.stringify(refused.json)).not.toContain("SECRET")
    }
    // A folder that is a link out of the artifact folder.
    const linked = await call(taskArtifact("artifacts/linked/index.html"))
    expect(linked.status).toBeGreaterThanOrEqual(400)
    expect(JSON.stringify(linked.json)).not.toContain("SECRET")
    // A page that is a link out of its folder.
    const evil = await call(taskArtifact("artifacts/two-pages/evil.html"))
    expect(evil.status).toBeGreaterThanOrEqual(400)
    expect(JSON.stringify(evil.json)).not.toContain("SECRET")
    // The project's folder is no task's, nor the task's the project's.
    expect((await call(projectArtifact("artifacts/two-pages/index.html"))).status).toBe(400)
  })

  test("a folder over the file cap is refused with its reason", async () => {
    const many = join(dir, "artifacts", "many-files")
    mkdirSync(many, { recursive: true })
    await writeFile(join(many, "index.html"), "<p>x</p>")
    for (let n = 0; n <= ARTIFACT_FOLDER_MAX_FILES; n++)
      await writeFile(join(many, `f${n}.txt`), "x")
    const refused = await call(taskArtifact("artifacts/many-files/index.html"))
    expect(refused.status).toBe(400)
    expect(JSON.stringify(refused.json)).toContain(`at most ${ARTIFACT_FOLDER_MAX_FILES} files`)
  })
})

describe("comments", () => {
  test("a spot names its page; a comment on any page counts for the artifact; resolving works", async () => {
    const file = "artifacts/two-pages/index.html"
    const onSettings = await call(taskArtifact(file, "/comments"), {
      method: "POST",
      body: {
        remark: "Heading is too small",
        spot: { x: 40, y: 50, section: "1 Settings", page: "settings.html" },
      },
    })
    expect(onSettings.json.comment).toMatchObject({
      doc: file,
      spot: { x: 40, y: 50, section: "1 Settings", page: "settings.html" },
    })
    const onEntry = await call(taskArtifact(file, "/comments"), {
      method: "POST",
      body: { remark: "Counter is clear", spot: { x: 5, y: 6 } },
    })
    expect((onEntry.json.comment as { spot: { page?: string } }).spot.page).toBeUndefined()
    // A page name that climbs out is not kept.
    const odd = await call(taskArtifact(file, "/comments"), {
      method: "POST",
      body: { remark: "Odd", spot: { x: 1, y: 1, page: "../x.html" } },
    })
    expect((odd.json.comment as { spot: { page?: string } }).spot.page).toBeUndefined()
    // A comment sent against a page's own file belongs to the artifact as well.
    const viaPage = await call(taskArtifact("artifacts/two-pages/settings.html", "/comments"), {
      method: "POST",
      body: { remark: "Whole page" },
    })
    expect(viaPage.status).toBe(200)
    expect((await listTask()).find((d) => d.name === "two-pages")?.comments).toBe(4)
    const id = (onEntry.json.comment as { id: string }).id
    expect(
      (await call(taskArtifact(file, "/resolve"), { method: "POST", body: { id } })).status,
    ).toBe(200)
    expect((await listTask()).find((d) => d.name === "two-pages")?.comments).toBe(3)
  })
})

describe("the workspace on a folder's files", () => {
  test("source, a new page, an edit and history of one file", async () => {
    const file = "artifacts/two-pages/settings.html"
    const source = await call(taskArtifact(file, "/source"))
    expect(source.status).toBe(200)
    expect(source.json.html as string).toContain("Settings")
    const edited = await call(taskArtifact(file, "/workspace"), {
      method: "POST",
      body: { action: "metadata", title: "Settings, edited", expected: source.json.revision },
    })
    expect(edited.status).toBe(200)
    const history = await call(taskArtifact(file, "/history"))
    const revisions = history.json.revisions as { file: string }[]
    expect(revisions.length).toBeGreaterThan(0)
    expect(revisions.every((r) => r.file === file)).toBe(true)
    const entryHistory = await call(taskArtifact("artifacts/two-pages/index.html", "/history"))
    // The page nobody saved here has the one revision that holds it as it is.
    expect(entryHistory.json.revisions).toMatchObject([{ action: "changed" }])
    const created = await call(taskArtifact("artifacts/two-pages/about.html", "/workspace"), {
      method: "POST",
      body: {
        action: "write",
        html: "<!doctype html><html><head><title>About</title></head><body><p>about</p></body></html>",
        expected: "0",
      },
    })
    expect(created.status).toBe(200)
    const pages = (await listTask()).find((d) => d.name === "two-pages")?.pages
    expect(pages?.map((p) => p.page)).toEqual(["index.html", "about.html", "settings.html"])
    expect(pages?.find((p) => p.page === "settings.html")?.title).toBe("Settings, edited")
  })
})

describe("pictures, one per page", () => {
  test("none without a Chrome: the list never waits", async () => {
    const folder = (await listTask()).find((d) => d.name === "two-pages")
    expect(folder?.thumb).toBeNull()
    expect(folder?.pages?.every((p) => p.thumb === null)).toBe(true)
  })

  test.skipIf(findChrome((n) => process.env[n]) === null)(
    "with a Chrome, each page is drawn from its packed page, under a key of its own",
    async () => {
      const chrome = findChrome((n) => process.env[n])
      const thumbs = new Thumbs(ctx, () => chrome)
      const { createHandler } = await import("../../src/server/serve.ts")
      const { Hub } = await import("../../src/server/watch.ts")
      handle = createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub(), {
        opener,
        thumbs,
      })
      await listTask()
      await thumbs.idle()
      const drawn = (await listTask()).find((d) => d.name === "two-pages")
      const keys = drawn?.pages?.map((p) => p.thumb) ?? []
      expect(keys.length).toBeGreaterThan(1)
      for (const key of keys) expect(key).toMatch(/^[0-9a-f]{20}$/)
      expect(new Set(keys).size).toBe(keys.length)
      expect(drawn?.thumb).toBe(keys[0] as string)
      const picture = await call(
        taskArtifact("artifacts/two-pages/settings.html", `/thumb?k=${keys[2]}`),
      )
      expect(picture.status).toBe(200)
      expect(picture.response.headers.get("content-type")).toBe("image/png")
    },
  )
})

describe("artifact shot", () => {
  test.skipIf(findChrome((n) => process.env[n]) === null)(
    "draws a folder artifact from its packed page, found by its name, whole or by one of its parts",
    async () => {
      const out = join(repo.root, "folder-shot.png")
      const task = taskId.split("~").at(-1) as string
      const shot = await repo.run(["artifact", "shot", "two-pages", "--out", out, "--task", task])
      expect(shot.json).toMatchObject({ ok: true, artifact: "two-pages", picture: out })
      const bytes = new Uint8Array(await Bun.file(out).arrayBuffer())
      expect([...bytes.slice(1, 4)].map((b) => String.fromCharCode(b)).join("")).toBe("PNG")
      const part = await repo.run([
        "artifact",
        "shot",
        "two-pages",
        "--section",
        "1 Home",
        "--task",
        task,
      ])
      expect(part.json.ok).toBe(true)
    },
  )
})

describe("the watcher", () => {
  test("any file inside an artifact's folder is an artifact change", () => {
    expect(classify("/r/docs/plans/t/artifacts/two-pages/app.jsx")).toBe("artifact-changed")
    expect(classify("/r/docs/plans/t/artifacts/two-pages/fonts/a.woff2")).toBe("artifact-changed")
    expect(classify("/r/docs/artifacts/app/style.css")).toBe("artifact-changed")
    expect(classify("/r/src/artifact/ui/File.tsx")).toBe("task-changed")
    expect(classify("/r/docs/plans/t/03-plan.md")).toBe("task-changed")
  })
})
