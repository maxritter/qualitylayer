import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { checkArtifactCmd } from "../../src/cli/commands/artifact-check.ts"
import { shotOutputPath } from "../../src/cli/commands/artifact-render.ts"
import { pagesToCheck, projectHome, taskHome } from "../../src/cli/commands/artifact-shared.ts"
import { showCmd } from "../../src/cli/commands/artifact-show.ts"
import { artifactCheckHelper, artifactReviewBrief } from "../../src/core/briefs-artifact.ts"
import { writeConfig } from "../../src/core/config.ts"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { draftWarningsAside } from "../../src/core/gate/draft.ts"
import { subagentModel } from "../../src/core/helper-staff.ts"
import { type World, world } from "../helpers/lastingWorld.ts"

let fixture: World

beforeAll(async () => {
  fixture = await world({ offline: true })
})

afterAll(async () => {
  await fixture?.cleanup()
})

describe("regression fixes across config, tasks and artifacts", () => {
  test("1. a non-alias model for claude-code helpers settles to the recommended one", async () => {
    const repo = await fixture.repo("subagent-model")
    // Claude Code's helpers and reviewers take only its aliases: another id settles on read.
    await writeConfig(repo.ctx, {
      models: {
        ...DEFAULT_CONFIG.models,
        "claude-code": {
          helpers: "gemini-4-neon",
          judge: "gemini-4-neon",
          design: "gemini-4-neon",
        },
      },
    })
    expect(await subagentModel(repo.ctx, "claude-code", "artifact-check")).toBe(
      DEFAULT_CONFIG.models["claude-code"].design,
    )

    await writeConfig(repo.ctx, {
      models: {
        ...DEFAULT_CONFIG.models,
        "claude-code": { helpers: "sonnet", judge: "opus", design: "opus" },
      },
    })
    expect(await subagentModel(repo.ctx, "claude-code", "artifact-check")).toBe("opus")
  })

  test("2 & 9. folder artifact review brief and pagesToCheck cover every page and note missing pictures", async () => {
    const brief = artifactReviewBrief(
      {
        artifact: "studio-redesign",
        file: "/repo/docs/artifacts/studio-redesign/index.html",
        repoRoot: "/repo",
        views: [{ width: 1280, theme: "light" }],
        pages: [
          {
            page: "index",
            file: "/repo/docs/artifacts/studio-redesign/index.html",
            views: [{ width: 1280, theme: "light" }],
          },
          {
            page: "live",
            file: "/repo/docs/artifacts/studio-redesign/live.html",
            views: [{ width: 1280, theme: "dark" }],
          },
        ],
        asked: "Check all views",
      },
      '## QualityLayer command\n\n`["/Users/max/.qualitylayer/bin/qualitylayer"]`',
    )
    expect(brief).toContain("covers its 2 pages")
    expect(brief).toContain("artifact shot studio-redesign --page live")
    expect(brief).toContain("artifact check studio-redesign --page live --render")
    expect(brief).toContain("do not exist yet")

    const helper = artifactCheckHelper(
      {
        slug: "2026-11-26-demo",
        repoRoot: "/repo",
      } as never,
      {
        id: "dc-1",
        name: "studio",
        file: "/repo/docs/plans/demo/artifacts/studio.html",
        shots: [{ width: 1440, theme: "light", out: "/tmp/a.png" }],
        doneMeans: "1. Works",
      },
    )
    expect(helper.brief).toContain("do not exist yet")

    const repo = await fixture.repo("multi-page-check")
    const folder = join(repo.dir, "docs", "artifacts", "multi")
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, "index.html"), "<html><title>A</title></html>")
    await writeFile(join(folder, "live.html"), "<html><title>B</title></html>")
    const ref = { id: "repo-1", root: repo.dir, commonDir: join(repo.dir, ".git") }
    const home = projectHome(ref)
    const entry = {
      name: "multi",
      file: "docs/artifacts/multi/index.html",
      path: join(folder, "index.html"),
      showMe: false,
      folder: { dir: folder, pages: ["index.html", "live.html"] },
    }
    const pages = await pagesToCheck({ repo: ref, task: null }, { home, entry }, undefined)
    expect(pages.ok).toBe(true)
    if (pages.ok) expect(pages.data.map((p) => p.file)).toHaveLength(2)
  })

  test("7b. draftWarningsAside returns empty string for 0 warnings", () => {
    expect(draftWarningsAside(0)).toBe("")
    expect(draftWarningsAside(1)).toContain("1 warning(s) are in `warnings`")
  })

  test("8. artifact show rejects flag-shaped --changed value without modifying source", async () => {
    const repo = await fixture.repo("show-flag-guard")
    const artDir = join(repo.dir, "docs", "artifacts")
    await mkdir(artDir, { recursive: true })
    const file = join(artDir, "demo.html")
    const original = "<!doctype html><html><head><title>Demo</title></head><body>Hi</body></html>"
    await writeFile(file, original)
    const ref = { id: "repo-1", root: repo.dir, commonDir: join(repo.dir, ".git") }
    const res = await showCmd(repo.ctx, { repo: ref, task: null }, "demo", {
      changed: "--no-open",
    })
    expect(res.ok).toBe(false)
    expect(await readFile(file, "utf8")).toBe(original)
  })

  test("10. shotOutputPath isolates task shots and artifact check reports scope and path", async () => {
    const repo = await fixture.repo("task-shots-scope")
    const taskDir = join(repo.dir, "docs", "plans", "2026-11-26-t")
    const taskRuntime = join(fixture.root, "tasks", "repo-1~2026-11-26-t")
    await mkdir(join(taskDir, "artifacts"), { recursive: true })
    const artPath = join(taskDir, "artifacts", "demo.html")
    await writeFile(
      artPath,
      '<!doctype html><html><head><title>Demo</title></head><body><section id="s1" data-screen-label="Main">Hello</section></body></html>',
    )
    const ref = { id: "repo-1", root: repo.dir, commonDir: join(repo.dir, ".git") }
    const task = {
      slug: "2026-11-26-t",
      title: "Demo",
      repoId: "repo-1",
      repoRoot: repo.dir,
      dir: taskDir,
      runtimeDir: taskRuntime,
    } as never
    const tHome = taskHome(task)
    const entry = {
      name: "demo",
      file: "artifacts/demo.html",
      path: artPath,
      showMe: false,
    }
    const taskShot = shotOutputPath(repo.ctx, {
      at: { repo: ref, task },
      entry,
      flags: {},
      view: { width: 1280, theme: "light" },
      home: tHome,
    })
    expect(taskShot.startsWith(join(taskRuntime, "artifacts", "shots"))).toBe(true)

    const checked = await checkArtifactCmd(repo.ctx, { repo: ref, task }, "demo", {})
    expect(checked.ok).toBe(true)
    if (checked.ok) {
      const data = checked.data as { scope?: string; path?: string }
      expect(data.scope).toBe("task")
      expect(data.path).toBe(artPath)
    }
  })
})
