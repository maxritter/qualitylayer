import { afterAll, describe, expect, test } from "bun:test"
import { lstat, readFile } from "node:fs/promises"
import { join } from "node:path"
import {
  draftOnArtifact,
  parseOnPages,
  type WriteTask,
} from "../../src/core/artifact/lasting-write.ts"
import type { ArtifactHome } from "../../src/core/artifact/store.ts"
import {
  artifactHistory,
  mutateArtifact,
  readArtifactSource,
  sourceRevision,
} from "../../src/core/artifact/workspace.ts"
import { historyDir } from "../../src/core/artifact/workspace-history.ts"
import {
  ARTIFACT_HISTORY_MAX_BYTES,
  ARTIFACT_REVISIONS_KEPT,
  ARTIFACT_SOURCE_MAX_BYTES,
} from "../../src/core/home-caps.ts"
import { config, page as lastingPage, type World, world } from "../helpers/lastingWorld.ts"
import { memCtx } from "../helpers/memCtx.ts"

const home: ArtifactHome = {
  scope: "task",
  dir: "/repo/docs/plans/artifacts",
  runtimeDir: "/fake-home/test/.qualitylayer/projects/p/tasks/artifacts",
}
const file = "artifacts/welcome.html"
const page = (title: string) =>
  `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`

describe("native artifact source and revisions", () => {
  test("revision provenance records actual writes without claiming authorship of external source", async () => {
    const { ctx, clock } = memCtx({ env: { CLAUDE_CODE_SESSION_ID: "session-one" } })
    const attributed: ArtifactHome = {
      ...home,
      provenance: {
        task: { id: "project~task", title: "Change Welcome" },
        captureSession: true,
      },
    }
    await ctx.fs.writeFile(`${home.dir}/${file}`, page("External"))
    const source = await readArtifactSource(ctx, home, file)
    if (!source.ok) throw new Error(source.error.message)
    clock.set(1_792_000_000_001)
    const edited = await mutateArtifact(ctx, attributed, file, {
      action: "write",
      html: page("Recorded"),
      expected: source.data.revision,
    })
    expect(edited.ok).toBe(true)
    const history = await artifactHistory(ctx, home, file)
    if (!history.ok) throw new Error(history.error.message)
    expect(history.data.current?.revision).toBe(edited.ok ? edited.data.revision : "")
    expect(history.data.revisions.find((r) => r.action === "saved")?.recordedBy).toEqual({
      task: { id: "project~task", title: "Change Welcome" },
      session: { id: "session-one", agent: "claude-code" },
    })
    expect(history.data.revisions.find((r) => r.action === "write")?.recordedBy).toBeUndefined()
    await ctx.fs.writeFile(`${home.dir}/${file}`, page("Edited outside QualityLayer"))
    const external = await artifactHistory(ctx, home, file)
    if (!external.ok) throw new Error(external.error.message)
    expect(external.data.current?.revision).not.toBe(history.data.current?.revision)
    expect(
      external.data.revisions.some((r) => r.revision === external.data.current?.revision),
    ).toBe(false)
  })

  test("App writes record task context without inheriting the server's agent session", async () => {
    const { ctx } = memCtx({ env: { CODEX_THREAD_ID: "server-session" } })
    const attributed: ArtifactHome = {
      ...home,
      provenance: { task: { id: "project~task", title: "Welcome" } },
    }
    const made = await mutateArtifact(ctx, attributed, file, {
      action: "write",
      html: page("Welcome"),
      expected: "0",
    })
    expect(made.ok).toBe(true)
    const history = await artifactHistory(ctx, attributed, file)
    if (!history.ok) throw new Error(history.error.message)
    expect(history.data.revisions[0]?.recordedBy).toEqual({
      task: { id: "project~task", title: "Welcome" },
    })
  })

  test("create, update, stale write refusal, metadata and readback", async () => {
    const { ctx } = memCtx()
    const made = await mutateArtifact(ctx, home, file, {
      action: "write",
      html: page("Welcome"),
      expected: "0",
    })
    expect(made.ok).toBe(true)
    if (!made.ok) return
    expect((await readArtifactSource(ctx, home, file)).ok).toBe(true)
    const edited = await mutateArtifact(ctx, home, file, {
      action: "metadata",
      title: "Start here",
      purpose: "Pick a project",
      expected: made.data.revision,
    })
    expect(edited.ok).toBe(true)
    expect(
      (
        await mutateArtifact(ctx, home, file, {
          action: "write",
          html: page("Lost edit"),
          expected: made.data.revision,
        })
      ).ok,
    ).toBe(false)
    const read = await readArtifactSource(ctx, home, file)
    expect(read.ok && read.data.meta).toMatchObject({
      title: "Start here",
      purpose: "Pick a project",
    })
  })
  test("copy is separate, rename refuses an existing target, delete and restore retain history", async () => {
    const { ctx } = memCtx()
    const made = await mutateArtifact(ctx, home, file, {
      action: "write",
      html: page("Welcome"),
      expected: "0",
    })
    if (!made.ok) throw new Error(made.error.message)
    expect(
      (
        await mutateArtifact(ctx, home, file, {
          action: "copy",
          name: "alternative",
          expected: made.data.revision,
        })
      ).ok,
    ).toBe(true)
    expect(
      (
        await mutateArtifact(ctx, home, file, {
          action: "rename",
          name: "alternative",
          expected: made.data.revision,
        })
      ).ok,
    ).toBe(false)
    expect(
      (await mutateArtifact(ctx, home, file, { action: "delete", expected: made.data.revision }))
        .ok,
    ).toBe(true)
    expect((await readArtifactSource(ctx, home, file)).ok).toBe(false)
    const revisions = await artifactHistory(ctx, home, file)
    expect(revisions.ok && revisions.data.revisions.length).toBeGreaterThan(0)
    if (!revisions.ok) return
    const restored = await mutateArtifact(ctx, home, file, {
      action: "restore",
      expected: "0",
      id: revisions.data.revisions[0]?.id ?? "",
    })
    expect(restored.ok).toBe(true)
    const read = await readArtifactSource(ctx, home, file)
    expect(read.ok && read.data.html).toBe(page("Welcome"))
  })
  test("task documents keep referenced artifacts until their reference is removed", async () => {
    const { ctx } = memCtx()
    const made = await mutateArtifact(ctx, home, file, {
      action: "write",
      html: page("Welcome"),
      expected: "0",
    })
    if (!made.ok) throw new Error(made.error.message)
    await ctx.fs.writeFile(`${home.dir}/03-plan.md`, `\`\`\`artifact\n${file}\n\`\`\``)
    expect(
      (await mutateArtifact(ctx, home, file, { action: "delete", expected: made.data.revision }))
        .ok,
    ).toBe(false)
    expect(
      (
        await mutateArtifact(ctx, home, file, {
          action: "rename",
          name: "other",
          expected: made.data.revision,
        })
      ).ok,
    ).toBe(false)
  })
  test("concurrent edits allow one winner and return a conflict to the other", async () => {
    const { ctx } = memCtx()
    const made = await mutateArtifact(ctx, home, file, {
      action: "write",
      html: page("Welcome"),
      expected: "0",
    })
    if (!made.ok) throw new Error(made.error.message)
    const results = await Promise.all(
      ["A", "B"].map((title) =>
        mutateArtifact(ctx, home, file, {
          action: "write",
          html: page(title),
          expected: made.data.revision,
        }),
      ),
    )
    expect(results.filter((r) => r.ok)).toHaveLength(1)
  })
  test("rejects traversal, symlink source, oversized HTML and non-HTML", async () => {
    const { ctx } = memCtx()
    for (const name of [
      "artifacts/../escape.html",
      "artifacts/UPPER.html",
      "docs/artifacts/foreign.html",
    ])
      expect(
        (
          await mutateArtifact(ctx, home, name, {
            action: "write",
            html: page("Bad"),
            expected: "0",
          })
        ).ok,
      ).toBe(false)
    expect(
      (
        await mutateArtifact(ctx, home, file, {
          action: "write",
          html: "x".repeat(ARTIFACT_SOURCE_MAX_BYTES + 1),
          expected: "0",
        })
      ).ok,
    ).toBe(false)
    expect(
      (
        await mutateArtifact(ctx, home, file, {
          action: "write",
          html: "plain text",
          expected: "0",
        })
      ).ok,
    ).toBe(false)
    const stat = ctx.fs.lstat
    ctx.fs.lstat = async (path) =>
      path.endsWith("welcome.html") ? { kind: "symlink", mode: 0o777 } : (stat?.(path) ?? null)
    expect((await readArtifactSource(ctx, home, file)).ok).toBe(false)
  })
  test("a page of real pictures is accepted, and its history stays inside the byte budget", async () => {
    const { ctx, clock } = memCtx()
    // 8 MiB of `data:` pictures: over the old 2 MiB cap, under the page's 10 MiB.
    const heavy = (n: number) =>
      page(`Pictures ${n}`).replace("</body>", `<!--${"x".repeat(8 * 1024 * 1024)}--></body>`)
    let expected = "0"
    const writes = Math.ceil(ARTIFACT_HISTORY_MAX_BYTES / (8 * 1024 * 1024)) + 3
    for (let n = 0; n < writes; n++) {
      clock.set(clock.now() + 1)
      const saved = await mutateArtifact(ctx, home, file, {
        action: "write",
        html: heavy(n),
        expected,
      })
      if (!saved.ok) throw new Error(saved.error.message)
      expected = saved.data.revision
    }
    const all = await artifactHistory(ctx, home, file)
    if (!all.ok) throw new Error(all.error.message)
    // The oldest revisions went; the newest is still there and the page itself reads back.
    expect(all.data.revisions.length).toBeLessThan(writes)
    expect(all.data.revisions.length).toBeGreaterThan(1)
    expect(all.data.revisions.length * 8 * 1024 * 1024).toBeLessThanOrEqual(
      ARTIFACT_HISTORY_MAX_BYTES,
    )
    const source = await readArtifactSource(ctx, home, file)
    expect(source.ok && source.data.revision).toBe(expected)
  })
  test("history is bounded and another artifact's revision cannot be restored", async () => {
    const { ctx, clock } = memCtx()
    let expected = "0"
    for (let n = 0; n < ARTIFACT_REVISIONS_KEPT + 2; n++) {
      clock.set(clock.now() + 1)
      const saved = await mutateArtifact(ctx, home, file, {
        action: "write",
        html: page(`Revision ${n}`),
        expected,
      })
      if (!saved.ok) throw new Error(saved.error.message)
      expected = saved.data.revision
    }
    const all = await artifactHistory(ctx, home, file)
    expect(all.ok && all.data.revisions.length).toBe(ARTIFACT_REVISIONS_KEPT)
    if (!all.ok) return
    expect(
      (
        await mutateArtifact(ctx, home, "artifacts/foreign.html", {
          action: "restore",
          expected: "0",
          id: all.data.revisions[0]?.id ?? "",
        })
      ).ok,
    ).toBe(false)
  })
  test("the history lists versions by the time they were made, not by the name of their file", async () => {
    const { ctx } = memCtx()
    const dir = historyDir(ctx, home)
    const keep = async (named: number, at: number, title: string) => {
      const html = page(title)
      const id = `${named}-${sourceRevision(html)}`
      const saved = { id, at, file, title, action: "saved", revision: sourceRevision(html), html }
      await ctx.fs.writeFile(`${dir}/${id}.json`, JSON.stringify(saved))
    }
    await keep(1_700_000_000_001, 1_700_000_009_999, "Later")
    await keep(1_700_000_000_002, 1_700_000_000_002, "Earlier")
    const read = await artifactHistory(ctx, home, file)
    if (!read.ok) throw new Error(read.error.message)
    expect(read.data.revisions.map(({ title }) => title)).toEqual(["Later", "Earlier"])
  })

  test("a task's artifact cannot follow a symbolic link in its plans ancestry", async () => {
    const { ctx } = memCtx()
    const stat = ctx.fs.lstat
    ctx.fs.lstat = async (path) =>
      path === "/repo/docs/plans" ? { kind: "symlink", mode: 0o777 } : (stat?.(path) ?? null)
    expect(
      (await mutateArtifact(ctx, home, file, { action: "write", html: page("Bad"), expected: "0" }))
        .ok,
    ).toBe(false)
  })
  test("an artifact mutation refuses a symbolic link at its lock path", async () => {
    const { ctx } = memCtx()
    const stat = ctx.fs.lstat
    ctx.fs.lstat = async (path) =>
      path.endsWith(".workspace-lock") ? { kind: "symlink", mode: 0o777 } : (stat?.(path) ?? null)
    expect(
      (await mutateArtifact(ctx, home, file, { action: "write", html: page("Bad"), expected: "0" }))
        .ok,
    ).toBe(false)
  })
  test("renaming cannot strand artifact comments under a missing filename", async () => {
    const { ctx } = memCtx()
    const made = await mutateArtifact(ctx, home, file, {
      action: "write",
      html: page("Welcome"),
      expected: "0",
    })
    if (!made.ok) throw new Error(made.error.message)
    await ctx.fs.writeFile(
      `${home.runtimeDir}/comments.json`,
      JSON.stringify([{ id: "c", doc: file, remark: "Keep the project picker", created: 1 }]),
    )
    expect(
      (
        await mutateArtifact(ctx, home, file, {
          action: "rename",
          name: "other",
          expected: made.data.revision,
        })
      ).ok,
    ).toBe(false)
    expect((await readArtifactSource(ctx, home, file)).ok).toBe(true)
  })
})

describe("artifact new --on with several pages", () => {
  const worlds: World[] = []
  afterAll(async () => {
    for (const w of worlds) await w.cleanup()
  })
  const model = ".qualitylayer/artifacts/app-model"
  const shared = '<link rel="stylesheet" href="style.css">'

  async function fresh() {
    const w = await world()
    worlds.push(w)
    const repo = await w.repo("site")
    await repo.write({
      [`${model}/artifact.json`]: config({ entry: "build-artifacts.html" }),
      [`${model}/build-artifacts.html`]: lastingPage("Build", "<p>Build</p>", shared),
      [`${model}/build-artifacts-codex.html`]: lastingPage("Codex", "<p>Codex</p>", shared),
      [`${model}/other.html`]: lastingPage("Other", "<p>Other</p>"),
      [`${model}/style.css`]: "body { color: black }\n",
    })
    const made = await repo.task("Fix the build card")
    const task: WriteTask = {
      slug: made.slug,
      title: made.title,
      dir: made.dir,
      repoRoot: made.repoRoot,
      repoId: made.repoId,
      runtimeDir: made.runtimeDir,
    }
    return { task }
  }

  test("reads comma-separated pages of one artifact", () => {
    expect(parseOnPages("app-model/build-artifacts,build-artifacts-codex")).toEqual({
      artifact: "app-model",
      pages: ["build-artifacts.html", "build-artifacts-codex.html"],
    })
    expect(parseOnPages("app-model/a, app-model/b.html")).toEqual({
      artifact: "app-model",
      pages: ["a.html", "b.html"],
    })
    expect(parseOnPages("app-model/a,other/b")).toBeNull()
    expect(parseOnPages("app-model")).toEqual({ artifact: "app-model", pages: [] })
  })

  test("two pages land in one draft, with their shared files once", async () => {
    const { task } = await fresh()
    const made = await draftOnArtifact(task, {
      artifact: "app-model",
      pages: ["build-artifacts.html", "build-artifacts-codex.html"],
      as: "build-card-fix",
    })
    if (!made.ok) throw new Error(made.error.message)
    expect(made.data.draft).toBe("build-card-fix")
    expect(made.data.file).toBe("artifacts/build-card-fix/build-artifacts.html")
    expect(made.data.copied).toEqual([
      "build-artifacts-codex.html",
      "build-artifacts.html",
      "style.css",
    ])
    const folder = join(task.dir, "artifacts", "build-card-fix")
    expect(await lstat(join(folder, "other.html")).catch(() => null)).toBeNull()
    const record = JSON.parse(await readFile(join(folder, "artifact.json"), "utf8"))
    expect(record.entry).toBe("build-artifacts.html")
    expect(record.draftOn.artifact).toBe("app-model")
    expect(Object.keys(record.draftOn.base).sort()).toEqual([
      "build-artifacts-codex.html",
      "build-artifacts.html",
      "style.css",
    ])
  })

  test("a page the artifact does not have errors and writes nothing", async () => {
    const { task } = await fresh()
    const made = await draftOnArtifact(task, {
      artifact: "app-model",
      pages: ["build-artifacts.html", "missing.html"],
      as: "build-card-fix",
    })
    expect(made.ok).toBe(false)
    expect(made.ok ? "" : made.error.message).toContain("missing.html")
    expect(await lstat(join(task.dir, "artifacts", "build-card-fix")).catch(() => null)).toBeNull()
  })
})
