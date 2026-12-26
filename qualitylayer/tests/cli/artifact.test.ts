// `qualitylayer artifact` through the real binary: an artifact made in the task or the project, kept out
// of git, shown again with what changed, listed with its parts, its comments read by the agent and
// surfaced by `next`, `artifact shot` without a Chrome.

import { afterEach, beforeAll, describe, expect, test } from "bun:test"
import { readdirSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { addArtifactComment } from "../../src/core/gate/comments.ts"
import { realCtx } from "../../src/ctx.ts"
import { packFolderPage } from "../../src/server/artifact-pack.ts"
import { findChrome } from "../../src/server/render.ts"
import { cachedRepo } from "../helpers/fixtureCache.ts"
import { runAgent, taskFolder } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo

/** A UI task the scripted agent left at the Plan: walked once, restored for every test that asks. */
let planned: Awaited<ReturnType<typeof runAgent>> | undefined
async function leftAtPlan() {
  repo = await cachedRepo("ui-task-at-plan", async (fresh) => {
    planned = await runAgent(fresh, "add a settings page", { stopAt: "plan", ui: true })
  })
  return planned as Awaited<ReturnType<typeof runAgent>>
}

beforeAll(async () => {
  await ensureBuilt()
})

afterEach(() => {
  repo?.cleanup()
})

const exclude = () => Bun.file(join(repo.repo, ".git", "info", "exclude")).text()

describe("artifact authoring guide", () => {
  test("returns local standards outside git without a task or external artifact tools", async () => {
    repo = await tmpRepo()
    const reply = await repo.run(["artifact", "guide"], {
      cwd: repo.home,
      env: { PATH: join(repo.root, "no-executables") },
    })
    expect(reply.code).toBe(0)
    expect(reply.json.ok).toBe(true)
    const guide = String(reply.json.instructions).replace(/\s+/g, " ")
    expect(guide.length).toBeGreaterThan(2500)
    expect(await Bun.file(join(repo.home, ".claude")).exists()).toBe(false)
    expect(await repo.git(["status", "--porcelain"])).toBe("")
  })

  test("carries the process on its own: no outside tool named", async () => {
    repo = await tmpRepo()
    const reply = await repo.run(["artifact", "guide"], { cwd: repo.home })
    const guide = String(reply.json.instructions).replace(/\s+/g, " ")
    expect(guide).toContain("artifact new <name> --wire")
    expect(guide).not.toMatch(/open-claude|impeccable/i)
  })

  test("returns the review prompt outside git without starting a workflow or loading external tools", async () => {
    repo = await tmpRepo()
    const reply = await repo.run(["artifact", "guide", "review"], {
      cwd: repo.home,
      env: { PATH: join(repo.root, "no-executables") },
    })
    expect(reply.code).toBe(0)
    expect(reply.json).toMatchObject({ ok: true, topic: "review" })
    expect(reply.json.instructions).toContain("Result: needs work")
    expect(await Bun.file(join(repo.home, ".claude")).exists()).toBe(false)
    expect(await repo.git(["status", "--porcelain"])).toBe("")
  })
})

describe("artifact outside a task", () => {
  test("goes into docs/artifacts, is kept out of git and is listed with its purpose", async () => {
    repo = await tmpRepo()
    const made = await repo.run(["artifact", "new", "onboarding", "--purpose", "The first run"])
    expect(made.json).toMatchObject({
      ok: true,
      scope: "project",
      file: "docs/artifacts/onboarding.html",
    })
    expect(made.json.fence).toBeUndefined()
    expect(String(made.json.message)).toContain("qualitylayer artifact guide")
    expect(String(made.json.message)).toContain("before the first artifact")
    const html = await Bun.file(join(repo.repo, "docs", "artifacts", "onboarding.html")).text()
    expect(html).toContain("<title>Onboarding</title>")
    expect(html).toContain('<meta name="description" content="The first run">')
    expect(html).not.toMatch(/https?:\/\//)
    expect(await exclude()).toContain("/docs/artifacts/")
    // git sees nothing of it.
    expect(await repo.git(["status", "--porcelain"])).toBe("")

    const listed = await repo.run(["artifact", "list"])
    expect(listed.json.project_artifacts).toEqual([
      expect.objectContaining({
        name: "onboarding",
        title: "Onboarding",
        purpose: "The first run",
        comments: 0,
      }),
    ])
    // The project is known to the App now, though it has no task.
    const [id] = readdirSync(join(repo.home, ".qualitylayer", "projects"))
    expect(
      await Bun.file(
        join(repo.home, ".qualitylayer", "projects", id as string, "project.json"),
      ).exists(),
    ).toBe(true)
  })

  test("a QualityLayer home written with .. makes the same artifact", async () => {
    repo = await tmpRepo()
    const state = `${repo.home}/elsewhere/../.qualitylayer`
    const made = await repo.run(["artifact", "new", "onboarding"], {
      env: { QUALITYLAYER_HOME: state },
    })
    expect(made.json).toMatchObject({ ok: true, file: "docs/artifacts/onboarding.html" })
  })

  test("artifact show marks it updated with what changed and tells the App", async () => {
    repo = await tmpRepo()
    await repo.run(["artifact", "new", "onboarding"])
    const shown = await repo.run([
      "artifact",
      "show",
      "onboarding",
      "--changed",
      "The steps are numbered",
    ])
    expect(shown.json).toMatchObject({
      ok: true,
      artifact: "onboarding",
      changed: "The steps are numbered",
      source: { html_written: true, timestamp_touched: true, reread_required: true },
    })
    expect(shown.json.opened).toBeUndefined()
    expect(String(shown.json.message)).toContain("Re-read")
    const html = await Bun.file(join(repo.repo, "docs", "artifacts", "onboarding.html")).text()
    expect(html).toContain('<meta name="ql:changed" content="The steps are numbered">')
    const touched = await repo.run(["artifact", "show", "onboarding"])
    expect(touched.json.source).toEqual({
      html_written: false,
      timestamp_touched: true,
      reread_required: true,
    })
    expect(await Bun.file(String(shown.json.path)).text()).toBe(html)
    const lasting = join(repo.repo, ".qualitylayer/artifacts/stable")
    await Bun.write(
      join(lasting, "artifact.json"),
      JSON.stringify({ v: 1, title: "Stable", purpose: "Stable source", entry: "index.html" }),
    )
    await Bun.write(join(lasting, "index.html"), html)
    const before = Bun.file(join(lasting, "index.html")).lastModified
    const stable = await repo.run([
      "artifact",
      "show",
      "stable",
      "--changed",
      "Only a report",
      "--project",
    ])
    expect(stable.json.ok).toBe(true)
    expect(stable.json.source).toEqual({
      html_written: false,
      timestamp_touched: false,
      reread_required: false,
    })
    expect(await Bun.file(join(lasting, "index.html")).text()).toBe(html)
    expect(Bun.file(join(lasting, "index.html")).lastModified).toBe(before)
    const missing = await repo.run(["artifact", "show", "nothing-here"])
    expect(missing.json.ok).toBe(false)
  })

  test("the starter page offers a sideways-scrolling frame for a fixed-width artboard on a phone", async () => {
    repo = await tmpRepo()
    const made = await repo.run(["artifact", "new", "board"])
    const html = await Bun.file(String(made.json.path)).text()
    expect(html).toMatch(/\.scroll-x\s*\{[^}]*overflow-x:\s*auto/)
    expect(html).toMatch(/\.scroll-x\s*\{[^}]*max-width:\s*100%/)
    expect(html).toContain('class="scroll-x"')
    expect(html).toContain('name="viewport" content="width=device-width, initial-scale=1"')
  })

  test("artifact shot says plainly when there is no Chrome to draw with", async () => {
    repo = await tmpRepo()
    await repo.run(["artifact", "new", "onboarding"])
    const shot = await repo.run(["artifact", "shot", "onboarding"], {
      env: { QUALITYLAYER_CHROME: "none" },
    })
    expect(shot.json.ok).toBe(false)
    expect((shot.json.error as { message: string }).message).toContain("needs Chrome or Chromium")
  })

  test.skipIf(findChrome((n) => process.env[n]) === null)(
    "artifact shot draws a PNG of the whole page, or of one part, with a local Chrome",
    async () => {
      repo = await tmpRepo()
      await repo.run(["artifact", "new", "onboarding"])
      const out = join(repo.root, "shot.png")
      const shot = await repo.run([
        "artifact",
        "shot",
        "onboarding",
        "--width",
        "800",
        "--theme",
        "dark",
        "--out",
        out,
      ])
      expect(shot.json).toMatchObject({ ok: true, picture: out, width: 800, theme: "dark" })
      const bytes = new Uint8Array(await Bun.file(out).arrayBuffer())
      expect([...bytes.slice(1, 4)].map((b) => String.fromCharCode(b)).join("")).toBe("PNG")
      const part = await repo.run([
        "artifact",
        "shot",
        "onboarding",
        "--section",
        "1 The first part",
      ])
      expect(String(part.json.picture)).toMatch(/onboarding-1-the-first-part-light-1280\.png$/)
      const none = await repo.run(["artifact", "shot", "onboarding", "--section", "nothing"])
      expect(none.json.ok).toBe(false)
    },
  )
})

// A page starts with the product it draws: its colours (a dark twin where the design file has one),
// type, radii and spacing, and its own fonts embedded, so a first draft already looks like the product.
describe("an artifact starts with the product's tokens and fonts", () => {
  const ARTIFACT_FILE = `---
name: Orders App
colors:
  bg: "#ffffff"
  accent: "#2076c5"
  accent-dark: "#5da3e5"
  accent-hover: "#1a649f"
typography:
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "14px"
  command:
    fontFamily: "Geist Mono, ui-monospace, monospace"
rounded:
  control: "8px"
spacing:
  sm: "8px"
---

# Orders App artifact
`
  const GEIST = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 1, 2, 3, 4])
  const GEIST_MONO = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 9, 8, 7, 6, 5])
  const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64")

  const pageOf = (name: string) =>
    Bun.file(join(repo.repo, "docs", "artifacts", `${name}.html`)).text()
  /** The CSS inside one braces block that opens at `opener`. */
  const block = (css: string, opener: string) => {
    const start = css.indexOf(opener)
    expect(start, opener).toBeGreaterThanOrEqual(0)
    let depth = 0
    for (let i = css.indexOf("{", start); i < css.length; i++) {
      if (css[i] === "{") depth++
      if (css[i] === "}" && --depth === 0) return css.slice(start, i + 1)
    }
    throw new Error(`${opener} never closes`)
  }

  test("the page takes the design file's colours, dark twin, type, radius, spacing and fonts", async () => {
    repo = await tmpRepo()
    await Bun.write(join(repo.repo, "app", "DESIGN.md"), ARTIFACT_FILE)
    await Bun.write(join(repo.repo, "app", "assets", "fonts", "geist-latin.woff2"), GEIST)
    await Bun.write(join(repo.repo, "app", "assets", "fonts", "geist-mono-latin.woff2"), GEIST_MONO)
    const made = await repo.run(["artifact", "new", "x", "--purpose", "y"])
    expect(made.json.ok).toBe(true)
    const html = await pageOf("x")
    const style = html.slice(html.indexOf("<style>"), html.indexOf("</style>"))
    const root = block(style, ":root {")
    const dark = block(style, "@media (prefers-color-scheme: dark)")
    expect(root).toContain("--ql-accent: #2076c5;")
    expect(dark).toContain("--ql-accent: #5da3e5;")
    // A colour without a twin repeats its light value in the dark block, and says why.
    expect(root).toContain("--ql-bg: #ffffff;")
    expect(dark).toMatch(/--ql-bg: #ffffff;\s*\/\*[^*]*no dark twin/)
    expect(dark).toMatch(/--ql-accent-hover: #1a649f;\s*\/\*[^*]*no dark twin/)
    expect(root).toContain("--font-sans: Geist, system-ui, sans-serif;")
    expect(root).toContain("--font-mono: Geist Mono, ui-monospace, monospace;")
    expect(root).toContain("--ql-radius-control: 8px;")
    expect(root).toContain("--ql-space-sm: 8px;")
    // The scaffold's own accent is gone.
    expect(html).not.toContain("#2563eb")
    // Each family gets its own file: the mono font is not Geist's.
    expect(style).not.toContain("@font-face")
    const fonts = html.slice(html.indexOf('<style id="ql-fonts">'), html.indexOf("</body>"))
    const faces = [...fonts.matchAll(/@font-face\s*\{[^}]*\}/g)].map((m) => m[0])
    expect(faces).toHaveLength(2)
    // The embedded fonts come last, so everything authored reads before their long lines.
    expect(html.indexOf('<style id="ql-fonts">')).toBeGreaterThan(html.lastIndexOf("</section>"))
    const before = html.slice(0, html.indexOf('<style id="ql-fonts">'))
    expect(before.split("\n").every((line) => line.length < 2000)).toBe(true)
    const faceOf = (family: string) => faces.find((f) => f.includes(`font-family: "${family}";`))
    const geist = faceOf("Geist")
    const mono = faceOf("Geist Mono")
    expect(geist).toContain(`url(data:font/woff2;base64,${b64(GEIST)})`)
    expect(geist).not.toContain(b64(GEIST_MONO))
    expect(mono).toContain(`url(data:font/woff2;base64,${b64(GEIST_MONO)})`)
    expect(html).toContain("app/DESIGN.md")
    // It opens with What this shows, before any part of the artifact.
    const first = /<body>\s*<section[^>]*data-screen-label="([^"]+)"/.exec(html)
    expect(first?.[1]).toBe("What this shows")
    expect(html).toContain("<dd>y</dd>")
    expect(html).not.toMatch(/https?:\/\//)
  })

  test("a design file at the repository root wins over one in a folder", async () => {
    repo = await tmpRepo()
    await Bun.write(join(repo.repo, "app", "DESIGN.md"), ARTIFACT_FILE)
    await Bun.write(
      join(repo.repo, "DESIGN.md"),
      ARTIFACT_FILE.replace("#2076c5", "#b00020").replace("app", "root"),
    )
    await repo.run(["artifact", "new", "x"])
    const html = await pageOf("x")
    expect(html).toContain("--ql-accent: #b00020;")
    expect(html).not.toContain("#2076c5")
  })

  test("a folder starts fluid and keeps exact local font files while a single page stays self-contained", async () => {
    repo = await tmpRepo()
    await Bun.write(join(repo.repo, "DESIGN.md"), ARTIFACT_FILE)
    await Bun.write(join(repo.repo, "assets/fonts/geist-latin.woff2"), GEIST)
    await Bun.write(join(repo.repo, "assets/fonts/geist-mono-latin.woff2"), GEIST_MONO)
    const made = await repo.run(["artifact", "new", "flow", "--folder", "--project"])
    expect(made.json.ok).toBe(true)
    const path = String(made.json.path)
    const folder = join(repo.repo, "docs/artifacts/flow")
    const html = await Bun.file(path).text()
    expect(html).toContain('content="width=device-width, initial-scale=1"')
    expect(html).toContain("url(geist-latin.woff2)")
    expect(html).toContain("url(geist-mono-latin.woff2)")
    expect(html).not.toContain("data:font/")
    expect(html).toContain("font files sit beside this page")
    expect(new Uint8Array(await Bun.file(join(folder, "geist-latin.woff2")).arrayBuffer())).toEqual(
      GEIST,
    )
    expect(
      new Uint8Array(await Bun.file(join(folder, "geist-mono-latin.woff2")).arrayBuffer()),
    ).toEqual(GEIST_MONO)
    const packed = await packFolderPage(folder, "index.html")
    expect(packed.ok).toBe(true)
    if (!packed.ok) return
    expect(packed.data.left).toEqual([])
    expect(packed.data.dropped).toEqual([])
    expect(packed.data.html).toContain(`data:font/woff2;base64,${b64(GEIST)}`)
    expect(packed.data.html).not.toMatch(/https?:\/\//)
    await repo.run(["artifact", "new", "one-page", "--project"])
    const single = await pageOf("one-page")
    expect(single).toContain(`data:font/woff2;base64,${b64(GEIST)}`)
    expect(single).toContain(`data:font/woff2;base64,${b64(GEIST_MONO)}`)
  })

  test("without a design file the page keeps its scaffold tokens and its comment says so", async () => {
    repo = await tmpRepo()
    await repo.run(["artifact", "new", "x", "--purpose", "y"])
    const html = await pageOf("x")
    expect(html).toContain("--ql-accent: #2563eb;")
    expect(html).not.toContain("@font-face")
    expect(html).toMatch(/<!--[\s\S]*no design file was found[\s\S]*-->/i)
    expect(/<body>\s*<section[^>]*data-screen-label="What this shows"/.test(html)).toBe(true)
  })
})

// A wireframe settles the layout before any polish: grey boxes, the system font, real labels, no
// product colours. It is still an artifact for show, shot and comments, but not the Plan's finished one.
describe("artifact new --wire", () => {
  const screens = (html: string) =>
    [...html.matchAll(/<div class="screen"[^>]*>/g)].map((m) => m[0])

  test("two layouts side by side for an -options name, with no colour tokens and the system font", async () => {
    repo = await tmpRepo()
    // A design file in the repository must not colour a wireframe.
    await Bun.write(
      join(repo.repo, "DESIGN.md"),
      '---\ncolors:\n  accent: "#2076c5"\n---\n\n# Artifact\n',
    )
    const made = await repo.run([
      "artifact",
      "new",
      "orders-options",
      "--wire",
      "--purpose",
      "two layouts",
    ])
    expect(made.json).toMatchObject({ ok: true, file: "docs/artifacts/orders-options.html" })
    const message = String(made.json.message)
    expect(message).toMatch(/wireframe/i)
    expect(message).toContain("only to answer an unresolved placement question")
    expect(made.json.fence).toBeUndefined()
    const html = await Bun.file(join(repo.repo, "docs", "artifacts", "orders-options.html")).text()
    expect(html).toContain('content="width=device-width, initial-scale=1"')
    expect(html).not.toContain("--ql-accent")
    expect(html).not.toContain("#2076c5")
    expect(html).not.toContain("@font-face")
    expect(html).toMatch(/body\s*\{[^}]*font-family:\s*system-ui/)
    expect(html).toContain('<meta name="description" content="two layouts">')
    const found = screens(html)
    expect(found).toHaveLength(2)
    for (const screen of found) expect(screen).toContain("data-screen-label=")
    expect(/<body>\s*<section[^>]*data-screen-label="What this shows"/.test(html)).toBe(true)
    expect(html).not.toMatch(/https?:\/\//)
    // The page lists its parts like any artifact.
    const listed = await repo.run(["artifact", "list"])
    const sections = (listed.json.project_artifacts as { sections: string[] }[])[0]?.sections
    expect(sections).toContain("What this shows")
    expect(sections?.length).toBe(3)
  })

  test("without -options the page holds one screen", async () => {
    repo = await tmpRepo()
    await repo.run(["artifact", "new", "orders", "--wire"])
    const html = await Bun.file(join(repo.repo, "docs", "artifacts", "orders.html")).text()
    expect(screens(html)).toHaveLength(1)
    expect(html).not.toMatch(/options:(?:start|end)/)
  })

  test.skipIf(findChrome((n) => process.env[n]) === null)(
    "artifact shot renders it at phone width",
    async () => {
      repo = await tmpRepo()
      await repo.run(["artifact", "new", "orders-options", "--wire", "--purpose", "two layouts"])
      const out = join(repo.root, "wire.png")
      const shot = await repo.run([
        "artifact",
        "shot",
        "orders-options",
        "--width",
        "390",
        "--out",
        out,
      ])
      expect(shot.json).toMatchObject({ ok: true, picture: out, width: 390 })
      const bytes = new Uint8Array(await Bun.file(out).arrayBuffer())
      expect([...bytes.slice(1, 4)].map((b) => String.fromCharCode(b)).join("")).toBe("PNG")
    },
  )
})

describe("artifact inside a task", () => {
  test("goes into the task's artifacts/ with the fence for the Plan", async () => {
    const trace = await leftAtPlan()
    repo.env.QUALITYLAYER_TASK = trace.taskSlug
    const dir = taskFolder(repo.repo, trace.taskSlug)
    const made = await repo.run(["artifact", "new", "settings", "--purpose", "The settings page"])
    expect(made.json).toMatchObject({
      ok: true,
      scope: "task",
      task: trace.taskSlug,
      file: "artifacts/settings.html",
      fence: "```artifact\nartifacts/settings.html\n```",
    })
    expect(await Bun.file(join(dir, "artifacts", "settings.html")).exists()).toBe(true)
    expect(await exclude()).toContain("/docs/plans/*/artifacts/")
    const project = await repo.run(["artifact", "new", "board", "--project"])
    expect(project.json.file).toBe("docs/artifacts/board.html")

    const flow = await repo.run(["artifact", "new", "flow", "--task", trace.taskSlug])
    expect(flow.json).toMatchObject({ ok: true, file: "artifacts/flow.html", scope: "task" })
    expect(await Bun.file(join(dir, "artifacts", "flow.html")).exists()).toBe(true)
    const inspected = await repo.run(["artifact", "inspect", "flow", "--task", trace.taskSlug])
    expect(inspected.json.file).toBe("artifacts/flow.html")
    expect(inspected.json.path).toBe(join(dir, "artifacts", "flow.html"))

    const listed = await repo.run(["artifact", "list"])
    expect((listed.json.task_artifacts as { name: string }[]).map((d) => d.name).sort()).toEqual([
      "flow",
      "settings",
    ])
  })

  test("retire takes a superseded wireframe off the Artifacts list and the checks, and restore brings it back", async () => {
    const trace = await leftAtPlan()
    repo.env.QUALITYLAYER_TASK = trace.taskSlug
    const dir = taskFolder(repo.repo, trace.taskSlug)
    await repo.run(["artifact", "new", "settings-wire", "--wire"])
    await repo.run(["artifact", "new", "settings"])
    const names = async () =>
      ((await repo.run(["artifact", "list"])).json.task_artifacts as { name: string }[])
        .map((d) => d.name)
        .sort()
    expect(await names()).toEqual(["settings", "settings-wire"])

    const retired = await repo.run(["artifact", "retire", "settings-wire"])
    expect(retired.json, JSON.stringify(retired.json)).toMatchObject({ ok: true, deleted: true })
    expect(await names()).toEqual(["settings"])
    expect(await Bun.file(join(dir, "artifacts", "settings-wire.html")).exists()).toBe(false)
    // A fresh check no longer finds it; the finished artifact is untouched.
    expect((await repo.run(["artifact", "check", "settings-wire"])).json.ok).toBe(false)
    expect((await repo.run(["artifact", "check", "settings"])).json.ok).toBe(true)
    expect((await repo.run(["artifact", "retire", "settings-wire"])).json.ok).toBe(false)

    // Its history is kept: restore brings it back.
    const history = await repo.run(["artifact", "history", "settings-wire"])
    const revisions = (history.json.revisions ?? []) as { id: string }[]
    expect(revisions.length).toBeGreaterThan(0)
    const restored = await repo.run([
      "artifact",
      "restore",
      "settings-wire",
      "--revision",
      revisions[0]?.id ?? "",
      "--if-match",
      "0",
    ])
    expect(restored.json.ok, JSON.stringify(restored.json)).toBe(true)
    expect(await names()).toEqual(["settings", "settings-wire"])
  })

  test("earlier comments on a spot stay readable and resolvable; the brief no longer announces them", async () => {
    const trace = await leftAtPlan()
    repo.env.QUALITYLAYER_TASK = trace.taskSlug
    await repo.run(["artifact", "new", "settings"])
    const ctx = realCtx({ env: { HOME: repo.home }, cwd: repo.repo })
    const runtime = readdirSync(join(repo.home, ".qualitylayer", "projects"))
    const holder = {
      runtimeDir: join(
        repo.home,
        ".qualitylayer",
        "projects",
        runtime[0] as string,
        "tasks",
        trace.taskSlug,
      ),
    }
    await addArtifactComment(ctx, holder, "artifacts/settings.html", "Make the toggle bigger", {
      x: 120,
      y: 400,
      section: "1 The first part",
    })
    // QuickAsk sends marks straight to the agent: the brief no longer announces artifact comments.
    expect((await repo.run(["brief"])).json.artifact_comments).toBeUndefined()
    const read = await repo.run(["artifact", "comments", "settings"])
    expect(read.json.comments).toEqual([
      expect.objectContaining({
        n: 1,
        new: true,
        remark: "Make the toggle bigger",
        spot: { x: 120, y: 400 },
        section: "1 The first part",
      }),
    ])
    expect(String(read.json.then_do)).toContain("artifact show settings")
    const id = (read.json.comments as { id: string }[])[0]?.id as string
    const answered = await repo.run([
      "artifact",
      "comments",
      "settings",
      "resolve",
      id,
      "--answer",
      "Bigger now",
    ])
    expect(answered.json.resolved).toEqual([id])
    const after = await repo.run(["artifact", "comments", "settings"])
    expect(after.json.comments).toEqual([
      expect.objectContaining({ answer: "Bigger now", new: false }),
    ])
  })

  test("a typed comment on a task artifact needs the person's own words and keeps the exact page and anchor", async () => {
    const trace = await leftAtPlan()
    repo.env.QUALITYLAYER_TASK = trace.taskSlug
    expect((await repo.run(["artifact", "new", "settings", "--folder"])).code).toBe(0)
    const dir = join(taskFolder(repo.repo, trace.taskSlug), "artifacts", "settings")
    await Bun.write(
      join(dir, "billing.html"),
      '<!doctype html><title>Billing</title><section id="billing"><button id="save">Save account</button><div id="duplicate"></div><div id="duplicate"></div></section>',
    )
    const session = "artifact-comment-session"
    const words = "Please rename Save account to Save billing"
    await mkdir(join(repo.home, ".claude/projects/artifact"), { recursive: true })
    await Bun.write(
      join(repo.home, ".claude/projects/artifact", `${session}.jsonl`),
      `${JSON.stringify({ type: "user", sessionId: session, timestamp: "2026-10-19T07:00:01Z", message: { role: "user", content: words } })}\n`,
    )
    const env = {
      CLAUDE_CODE_SESSION_ID: session,
      QUALITYLAYER_AGENT: "claude-code",
      QUALITYLAYER_CHROME: "none",
    }
    const flags = ["--page", "billing", "--section", "save", "--asked", words]
    const saved = await repo.run(["artifact", "comments", "add", "settings", ...flags], { env })
    expect(saved.code).toBe(0)
    expect(saved.json.comment).toMatchObject({
      remark: words,
      spot: { page: "billing.html", section: "save" },
    })
    for (const bad of [
      ["--page", "billing", "--section", "save", "--asked", "Delete the project"],
      ["--page", "absent", "--section", "save", "--asked", words],
      ["--page", "billing", "--section", "absent", "--asked", words],
      ["--page", "billing", "--section", "duplicate", "--asked", words],
    ])
      expect(
        (await repo.run(["artifact", "comments", "add", "settings", ...bad], { env })).code,
      ).not.toBe(0)
    const read = await repo.run(["artifact", "comments", "settings", "--page", "billing"], { env })
    expect(read.json.comments).toHaveLength(1)
  })

  test("a show me makes an artifact of the task", async () => {
    repo = await tmpRepo()
    await runAgent(repo, "add a settings page", { stopAt: "plan" })
    const reply = await repo.run(["show", "the flow"])
    expect(String(reply.json.page)).toMatch(/artifacts[\\/]show-me-the-flow\.html$/)
    expect(reply.json.create).toBe(
      'qualitylayer artifact new show-me-the-flow --purpose "Show me: the flow"',
    )
  })
})
