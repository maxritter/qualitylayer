// The App's artifact routes against a real task and project: the lists of a task's and a project's
// artifacts, an artifact's page handed out as data with the no-network policy first and the bridge last,
// comments on a spot and resolving them, Open in browser and the task folder through the opener (a
// recorder here), the thumbnails, and the watcher naming an artifact's change. Nothing outside the folder
// that holds artifacts is ever read.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, readFileSync, realpathSync } from "node:fs"
import { rm, unlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { ARTIFACT_PAGE_CSP, BRIDGE } from "../../src/server/artifact-bridge.ts"
import type { Opener } from "../../src/server/open-file.ts"
import { findChrome } from "../../src/server/render.ts"
import { Thumbs } from "../../src/server/thumbs.ts"
import { classify } from "../../src/server/watch.ts"
import { LICENCE_NOTICE } from "../../src/workflow/notice.ts"
import { admitted } from "../helpers/admission.ts"
import { runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { replaceBody } from "../helpers/taskDocs.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41998
const BASE = `http://127.0.0.1:${PORT}`

let repo: TmpRepo
let ctx: Ctx
let handle: (request: Request) => Promise<Response>
let taskId = ""
let projectId = ""
let dir = ""
/** The Plan with this body, its frontmatter (the task's identity) kept. */
const planWith = (body: string) => replaceBody(readFileSync(join(dir, "01-plan.md"), "utf8"), body)
const calls: string[][] = []
const opener: Opener = {
  platform: "darwin",
  run: async (argv) => {
    calls.push(argv)
    return 0
  },
}

const PAGE = (title: string) =>
  `<!doctype html><html><head><title>${title}</title><meta name="description" content="What ${title} is for"></head><body><section id="a" data-screen-label="1 First">x</section></body></html>`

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

test("an open inner dialog owns keys before the bridge's viewer shortcuts", () => {
  const handlers = new Map<string, (event: unknown) => void>()
  const messages: unknown[] = []
  let openDialog = false
  const parent = { postMessage: (data: unknown) => messages.push(data) }
  runInNewContext(BRIDGE, {
    parent,
    document: {
      addEventListener() {},
      createElement: () => ({ remove() {} }),
      documentElement: { scrollWidth: 1280, scrollHeight: 900 },
      body: null,
      readyState: "loading",
      querySelector: () => null,
      querySelectorAll: (selector: string) => {
        // The page's parts and declared states, then the open dialog the keys are checked against.
        if (selector === "[data-screen-label][id]" || selector === "[data-ql-state]") return []
        expect(selector).toBe("dialog[open], [role='dialog'][aria-modal='true']")
        return [{ getClientRects: () => (openDialog ? [{}] : []) }]
      },
      head: { appendChild() {} },
    },
    addEventListener: (name: string, handler: (event: unknown) => void) => {
      handlers.set(name, handler)
    },
    getSelection: () => null,
    // The bridge pages by the window's height (PageUp, PageDown, Home, End).
    innerHeight: 900,
    innerWidth: 1280,
    setTimeout() {},
  })
  const key = (value: string, target = { tagName: "BUTTON" }) => {
    let prevented = false
    handlers.get("keydown")?.({
      key: value,
      target,
      preventDefault: () => {
        prevented = true
      },
    })
    return prevented
  }
  openDialog = true
  for (const value of ["Escape", "c", "f", "+", "-", "0"]) expect(key(value)).toBe(false)
  expect(messages).toEqual([])
  openDialog = false
  expect(key("Escape")).toBe(true)
  expect(messages).toEqual([{ type: "ql:artifact", kind: "key", key: "Escape" }])
  messages.length = 0
  expect(key("Escape", { tagName: "INPUT" })).toBe(false)
  expect(key("x")).toBe(false)
  expect(messages).toEqual([])
  handlers.get("message")?.({
    source: parent,
    data: { type: "ql:artifact", kind: "mode", mark: true, armed: false },
  })
  expect(messages).toContainEqual({
    type: "ql:artifact",
    kind: "layout",
    size: { width: 1280, height: 900 },
    sections: [],
  })
  messages.length = 0
  expect(key("c")).toBe(false)
  expect(messages).toEqual([{ type: "ql:artifact", kind: "key", key: "c" }])
  messages.length = 0
  openDialog = true
  expect(key("Escape")).toBe(false)
  expect(messages).toEqual([])
  handlers.get("message")?.({
    source: parent,
    data: { type: "ql:artifact", kind: "mode", mark: true, armed: true },
  })
  let pointerHeld = false
  handlers.get("pointerdown")?.({
    cancelable: true,
    preventDefault: () => {
      pointerHeld = true
    },
    stopPropagation() {},
    stopImmediatePropagation() {},
  })
  expect(pointerHeld).toBe(true)
})

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  const trace = await runAgent(repo, "add a settings page", { stopAt: "plan", ui: true })
  dir = taskFolder(repo.repo, trace.taskSlug)
  mkdirSync(join(dir, "artifacts"), { recursive: true })
  mkdirSync(join(repo.repo, "docs", "artifacts"), { recursive: true })
  await writeFile(join(dir, "artifacts", "settings.html"), PAGE("Settings"))
  await writeFile(
    join(dir, "artifacts", "show-me-the-flow.html"),
    "<title>show-me-the-flow</title><p>flow</p>",
  )
  await writeFile(join(dir, "artifacts", "notes.txt"), "not an artifact")
  await writeFile(join(repo.repo, "docs", "artifacts", "onboarding.html"), PAGE("Onboarding"))
  await writeFile(join(repo.repo, "secret.html"), "<p>outside</p>")
  await writeFile(
    join(dir, "01-plan.md"),
    planWith("# Plan\n\n## Interface\n\n```artifact\nartifacts/settings.html\n```\n"),
  )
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

test("workspace API checks revisions, retains history and restores deleted sources", async () => {
  const file = enc("artifacts/api-board.html")
  const base = `/api/tasks/${enc(taskId)}/artifacts/${file}`
  const made = await call(`${base}/workspace`, {
    method: "POST",
    body: { action: "write", html: PAGE("API board"), expected: "0" },
  })
  expect(made.status).toBe(200)
  const source = await call(`${base}/source`)
  expect(source.json.html).toContain("API board")
  const old = source.json.revision
  const edited = await call(`${base}/workspace`, {
    method: "POST",
    body: { action: "metadata", title: "Updated board", expected: old },
  })
  expect(edited.status).toBe(200)
  const attributed = await call(`${base}/history`)
  expect(attributed.status).toBe(200)
  expect(attributed.json.current).toMatchObject({ revision: edited.json.revision })
  expect((attributed.json.current as { updated: number }).updated).toBeGreaterThan(0)
  const currentEdit = (
    attributed.json.revisions as {
      action: string
      revision: string
      recordedBy?: { task?: { id: string }; session?: unknown }
    }[]
  ).find((r) => r.action === "saved" && r.revision === edited.json.revision)
  expect(currentEdit?.recordedBy?.task?.id).toBe(taskId)
  expect(currentEdit?.recordedBy?.session).toBeUndefined()
  const stale = await call(`${base}/workspace`, {
    method: "POST",
    body: { action: "delete", expected: old },
  })
  expect(stale.status).toBe(400)
  expect(JSON.stringify(stale.json)).toContain("changed since it was read")
  expect(
    (
      await call(`${base}/workspace`, {
        method: "POST",
        body: { action: "delete", expected: edited.json.revision },
      })
    ).status,
  ).toBe(200)
  const history = await call(`${base}/history`)
  expect(history.json.current).toBeUndefined()
  const saved = (history.json.revisions as { id: string }[])[0]
  expect(
    (
      await call(`${base}/workspace`, {
        method: "POST",
        body: { action: "restore", expected: "0", id: saved?.id },
      })
    ).status,
  ).toBe(200)
  expect((await call(`${base}/source`)).json.html).toContain("Updated board")
  await unlink(join(dir, "artifacts/api-board.html"))
})

test("an artifact drops only the leading agent licence notice and retains its own copy", async () => {
  const file = "artifacts/licence-preamble.html"
  await writeFile(
    join(dir, file),
    `${LICENCE_NOTICE}\u200b\n\n${PAGE("Notice kept in the artifact")}<p>${LICENCE_NOTICE}</p>`,
  )
  const served = await call(`/api/tasks/${enc(taskId)}/artifacts/${enc(file)}`)
  expect(served.status).toBe(200)
  const html = served.json.html as string
  expect(html.startsWith("<!doctype html>")).toBe(true)
  expect(html.split(LICENCE_NOTICE).length).toBe(2)
  await unlink(join(dir, file))
})

test("archived artifacts are read-only, and invalid pin coordinates are refused", async () => {
  const path = `/api/tasks/${enc(taskId)}/artifacts/${enc("artifacts/settings.html")}/comments`
  const invalid = await call(path, {
    method: "POST",
    body: { remark: "Keep the pin", spot: { x: -1, y: 20 } },
  })
  expect(invalid.status).toBe(400)
  await call(`/api/tasks/${enc(taskId)}/archive`, { method: "PUT", body: { archived: true } })
  try {
    expect(
      (await call(path, { method: "POST", body: { remark: "This task is archived" } })).status,
    ).toBe(400)
  } finally {
    await call(`/api/tasks/${enc(taskId)}/archive`, { method: "PUT", body: { archived: false } })
  }
})

describe("the lists", () => {
  test("a task lists only its own artifacts and older pages while the project keeps its separate list", async () => {
    const listed = await call(`/api/tasks/${enc(taskId)}/artifacts`)
    expect(listed.status).toBe(200)
    const own = listed.json.task as {
      file: string
      title: string
      purpose: string
      inPlan?: boolean
      showMe?: boolean
    }[]
    expect(own.map((d) => [d.file, d.title, d.inPlan ?? false, d.showMe ?? false]).sort()).toEqual([
      ["artifacts/settings.html", "Settings", true, false],
      ["artifacts/show-me-the-flow.html", "Show me: the flow", false, true],
    ])
    expect(listed.json).not.toHaveProperty("project")
    expect(listed.json.projectId).toBe(projectId)
    const home = await call(`/api/projects/${enc(projectId)}/artifacts`)
    expect((home.json.artifacts as { purpose: string }[])[0]?.purpose).toBe(
      "What Onboarding is for",
    )
  })
})

describe("one artifact's page", () => {
  test("is data with the no-network policy first and the error bridge before its content", async () => {
    const page = await call(`/api/tasks/${enc(taskId)}/artifacts/${enc("artifacts/settings.html")}`)
    expect(page.status).toBe(200)
    expect(page.response.headers.get("content-type")).toContain("application/json")
    const html = page.json.html as string
    expect(
      html.startsWith(
        `<!doctype html><meta http-equiv="Content-Security-Policy" content="${ARTIFACT_PAGE_CSP}">`,
      ),
    ).toBe(true)
    expect(html.indexOf("runtime-error")).toBeGreaterThan(0)
    expect(html.indexOf("runtime-error")).toBeLessThan(html.indexOf("data-screen-label"))
    const project = await call(
      `/api/projects/${enc(projectId)}/artifacts/${enc("docs/artifacts/onboarding.html")}`,
    )
    expect(project.json.html as string).toContain("Onboarding")
  })

  test("nothing outside the folder that holds artifacts is read", async () => {
    for (const file of [
      "../secret.html",
      "artifacts/../../secret.html",
      "docs/artifacts/onboarding.html",
      "artifacts/notes.txt",
      "01-plan.md",
    ]) {
      const refused = await call(`/api/tasks/${enc(taskId)}/artifacts/${enc(file)}`)
      expect(refused.status, file).toBeGreaterThanOrEqual(400)
      expect(JSON.stringify(refused.json)).not.toContain("outside")
    }
    const sideways = await call(
      `/api/projects/${enc(projectId)}/artifacts/${enc("artifacts/settings.html")}`,
    )
    expect(sideways.status).toBe(400)
  })
})

describe("comments on an artifact", () => {
  test("a spot, then resolved by the person; the task's own comments carry it", async () => {
    const file = enc("artifacts/settings.html")
    const posted = await call(`/api/tasks/${enc(taskId)}/artifacts/${file}/comments`, {
      method: "POST",
      body: { remark: "Bigger toggle", spot: { x: 120.4, y: 300, section: "1 First" } },
    })
    expect(posted.json.comment).toMatchObject({
      doc: "artifacts/settings.html",
      remark: "Bigger toggle",
      spot: { x: 120, y: 300, section: "1 First" },
    })
    const detail = (await call(`/api/tasks/${enc(taskId)}`)).json.task as {
      comments: { id: string; doc: string }[]
    }
    expect(detail.comments.some((c) => c.doc === "artifacts/settings.html")).toBe(true)
    const listed = (await call(`/api/tasks/${enc(taskId)}/artifacts`)).json.task as {
      file: string
      comments: number
    }[]
    expect(listed.find((d) => d.file === "artifacts/settings.html")?.comments).toBe(1)
    const id = (posted.json.comment as { id: string }).id
    expect(
      (
        await call(`/api/tasks/${enc(taskId)}/artifacts/${file}/resolve`, {
          method: "POST",
          body: { id },
        })
      ).status,
    ).toBe(200)
    const after = (await call(`/api/tasks/${enc(taskId)}/artifacts`)).json.task as {
      file: string
      comments: number
    }[]
    expect(after.find((d) => d.file === "artifacts/settings.html")?.comments).toBe(0)
    const empty = await call(`/api/tasks/${enc(taskId)}/artifacts/${file}/comments`, {
      method: "POST",
      body: { remark: " " },
    })
    expect(empty.status).toBe(400)
  })

  test("a project's artifact takes no comment: standalone feedback is retired", async () => {
    const file = enc("docs/artifacts/onboarding.html")
    const refused = await call(`/api/projects/${enc(projectId)}/artifacts/${file}/comments`, {
      method: "POST",
      body: { remark: "Shorter steps" },
    })
    expect(refused.status).toBe(400)
    expect(
      await Bun.file(
        join(repo.home, ".qualitylayer", "projects", projectId, "artifacts", "comments.json"),
      ).exists(),
    ).toBe(false)
  })
})

describe("opening", () => {
  test("Open in browser and Reveal start the opener on the artifact's own file; the task folder opens too", async () => {
    calls.length = 0
    const file = enc("artifacts/settings.html")
    expect(
      (
        await call(`/api/tasks/${enc(taskId)}/artifacts/${file}/open`, {
          method: "POST",
          body: { how: "browser" },
        })
      ).status,
    ).toBe(200)
    expect(calls.at(-1)).toEqual([
      "/usr/bin/open",
      realpathSync(join(dir, "artifacts", "settings.html")),
    ])
    await call(`/api/tasks/${enc(taskId)}/artifacts/${file}/open`, {
      method: "POST",
      body: { how: "reveal" },
    })
    expect(calls.at(-1)?.[1]).toBe("-R")
    const odd = await call(`/api/tasks/${enc(taskId)}/artifacts/${file}/open`, {
      method: "POST",
      body: { how: "run" },
    })
    expect(odd.status).toBe(400)
    expect(
      (
        await call(`/api/tasks/${enc(taskId)}/open`, {
          method: "POST",
          body: { file: ".", how: "folder" },
        })
      ).status,
    ).toBe(200)
    expect(calls.at(-1)).toEqual(["/usr/bin/open", realpathSync(dir)])
    const notFolder = await call(`/api/tasks/${enc(taskId)}/open`, {
      method: "POST",
      body: { file: "01-plan.md", how: "folder" },
    })
    expect(notFolder.status).toBe(400)
  })
})

describe("thumbnails", () => {
  test("project and lasting metadata reads omit rendering while default routes keep thumbnails", async () => {
    const libraryDir = join(repo.repo, ".qualitylayer/artifacts/metadata-library")
    mkdirSync(libraryDir, { recursive: true })
    await writeFile(
      join(libraryDir, "artifact.json"),
      JSON.stringify({
        v: 1,
        title: "Metadata library",
        purpose: "Metadata fixture",
        entry: "index.html",
      }),
    )
    await writeFile(join(libraryDir, "index.html"), PAGE("Metadata library"))
    let drawnPages = 0
    const thumbs = new Thumbs(
      ctx,
      () => "/fixture/chrome",
      async (_chrome, pages) => {
        drawnPages += pages.length
        return pages.map(() => new Error("This fixture only records requested renders"))
      },
    )
    const { createHandler } = await import("../../src/server/serve.ts")
    const { Hub } = await import("../../src/server/watch.ts")
    const previous = handle
    handle = createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub(), {
      opener,
      thumbs,
    })
    try {
      const projects = `/api/projects/${enc(projectId)}/artifacts`
      const lasting = `${projects}/metadata-library/lasting`
      const metadata = await call(`${projects}?thumbnails=0`)
      expect(metadata.status).toBe(200)
      expect(metadata.json.artifacts).toEqual(
        expect.arrayContaining([expect.objectContaining({ title: "Onboarding" })]),
      )
      const lookup = await call(`${lasting}?thumbnails=0`)
      expect(lookup.status).toBe(200)
      expect(lookup.json.artifact).toMatchObject({ title: "Metadata library" })
      await thumbs.idle()
      expect(drawnPages).toBe(0)
      expect(thumbs.stats()).toEqual({ queued: 0, requested: 0, latest: 0 })

      expect((await call(lasting)).status).toBe(200)
      await thumbs.idle()
      const fromLasting = drawnPages
      expect(fromLasting).toBeGreaterThan(0)
      expect((await call(projects)).status).toBe(200)
      await thumbs.idle()
      expect(drawnPages).toBeGreaterThan(fromLasting)
    } finally {
      await thumbs.idle()
      handle = previous
      await rm(libraryDir, { recursive: true, force: true })
    }
  })

  test("metadata-only task reads retain artifact details without starting thumbnail work", async () => {
    let drawnPages = 0
    const thumbs = new Thumbs(
      ctx,
      () => "/fixture/chrome",
      async (_chrome, pages) => {
        drawnPages += pages.length
        return pages.map(() => new Error("This fixture only records requested renders"))
      },
    )
    const { createHandler } = await import("../../src/server/serve.ts")
    const { Hub } = await import("../../src/server/watch.ts")
    const previous = handle
    handle = createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub(), {
      opener,
      thumbs,
    })
    try {
      const path = `/api/tasks/${enc(taskId)}/artifacts`
      const metadata = await call(`${path}?thumbnails=0`)
      expect(metadata.status).toBe(200)
      const listed = metadata.json.task as { file: string; thumb: string | null }[]
      expect(listed.some((artifact) => artifact.file === "artifacts/settings.html")).toBe(true)
      await thumbs.idle()
      expect(drawnPages).toBe(0)
      expect(thumbs.stats()).toEqual({ queued: 0, requested: 0, latest: 0 })

      const overview = await call("/api/artifacts?thumbnails=0")
      expect(overview.status).toBe(200)
      expect(overview.json.projects).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: projectId })]),
      )
      await thumbs.idle()
      expect(drawnPages).toBe(0)
      expect(thumbs.stats()).toEqual({ queued: 0, requested: 0, latest: 0 })

      const pictures = await call(path)
      expect(pictures.status).toBe(200)
      expect(pictures.json.task).toEqual(listed)
      await thumbs.idle()
      expect(drawnPages).toBeGreaterThan(0)
    } finally {
      await thumbs.idle()
      handle = previous
    }
  })

  test("none without a Chrome: the list never waits, and the picture route says not yet", async () => {
    const listed = (await call(`/api/tasks/${enc(taskId)}/artifacts`)).json.task as {
      thumb: string | null
    }[]
    expect(listed.every((d) => d.thumb === null)).toBe(true)
    const missing = await call(
      `/api/tasks/${enc(taskId)}/artifacts/${enc("artifacts/settings.html")}/thumb?k=00000000000000000000`,
    )
    expect(missing.status).toBe(404)
  })

  test.skipIf(findChrome((n) => process.env[n]) === null)(
    "with a Chrome, a picture is drawn in the background once, then listed and served for good",
    async () => {
      const chrome = findChrome((n) => process.env[n])
      const thumbs = new Thumbs(ctx, () => chrome)
      const { createHandler } = await import("../../src/server/serve.ts")
      const { Hub } = await import("../../src/server/watch.ts")
      handle = createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub(), {
        opener,
        thumbs,
      })
      // A document with a diagram is checked first, as the App does: its DOM must not take the socket.
      await writeFile(
        join(dir, "01-plan.md"),
        planWith(
          "# Plan\n\n## Interface\n\n```artifact\nartifacts/settings.html\n```\n\n```mermaid\nflowchart LR\n  A --> B\n```\n",
        ),
      )
      expect((await call(`/api/tasks/${enc(taskId)}/doc/01-plan.md`)).status).toBe(200)
      const first = (await call(`/api/tasks/${enc(taskId)}/artifacts`)).json.task as {
        file: string
        thumb: string | null
      }[]
      expect(first.find((d) => d.file === "artifacts/settings.html")?.thumb).toBeNull()
      await thumbs.idle()
      const second = (await call(`/api/tasks/${enc(taskId)}/artifacts`)).json.task as {
        file: string
        thumb: string | null
      }[]
      const key = second.find((d) => d.file === "artifacts/settings.html")?.thumb
      expect(key).toMatch(/^[0-9a-f]{20}$/)
      const picture = await call(
        `/api/tasks/${enc(taskId)}/artifacts/${enc("artifacts/settings.html")}/thumb?k=${key}`,
      )
      expect(picture.status).toBe(200)
      expect(picture.response.headers.get("content-type")).toBe("image/png")
      expect(picture.response.headers.get("cache-control")).toContain("immutable")
    },
  )
})

describe("the watcher", () => {
  test("an artifact's page, artifact show's note and a picture are an artifact change", () => {
    expect(classify("/r/docs/plans/t/artifacts/settings.html")).toBe("artifact-changed")
    expect(classify("/r/docs/artifacts/onboarding.html")).toBe("artifact-changed")
    expect(classify("/h/.qualitylayer/projects/p/artifacts/shown.json")).toBe("artifact-changed")
    expect(classify("/h/.qualitylayer/projects/p/artifacts/thumbs/0a1b.png")).toBe(
      "artifact-changed",
    )
    expect(classify("/r/docs/plans/t/01-plan.md")).toBe("task-changed")
  })
})
