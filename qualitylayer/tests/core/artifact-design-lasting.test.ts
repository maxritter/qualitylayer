import { describe, expect, test } from "bun:test"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DESIGN_ENTRY, folderArtifactOf, isArtifactDoc } from "../../src/core/artifact/format.ts"
import { readLasting } from "../../src/core/artifact/lasting.ts"
import { changedDraftPages } from "../../src/core/artifact/lasting-changed.ts"
import { draftOnArtifact } from "../../src/core/artifact/lasting-draft.ts"
import { listLasting } from "../../src/core/artifact/lasting-list.ts"
import { readDraft } from "../../src/core/artifact/lasting-read-draft.ts"
import { applyOpsToDesignDir, initDesignArtifact } from "../../src/core/design/store.ts"

describe("kind=design lasting artifacts, real draftOnArtifact", () => {
  test("format recognizes design.json while preserving strict html rules", () => {
    expect(isArtifactDoc(".qualitylayer/artifacts/stays-app/design.json")).toBe(true)
    expect(folderArtifactOf(".qualitylayer/artifacts/stays-app/design.json")?.page).toBe(
      DESIGN_ENTRY,
    )
    expect(isArtifactDoc(".qualitylayer/artifacts/stays-app/other.json")).toBe(false)
    expect(isArtifactDoc(".qualitylayer/artifacts/app-model/index.html")).toBe(true)
  })

  test("a draft on a design names its entry once a screen was added", async () => {
    const repo = await realpath(await mkdtemp(join(tmpdir(), "ql-lasting-design-")))
    const home = await realpath(await mkdtemp(join(tmpdir(), "ql-lasting-home-")))
    try {
      const runGit = async (args: string[]) => {
        const proc = Bun.spawn(["git", ...args], { cwd: repo, stdout: "pipe", stderr: "pipe" })
        await proc.exited
      }
      await runGit(["init", "-q"])
      await runGit(["config", "user.email", "test@example.com"])
      await runGit(["config", "user.name", "Test"])

      const init = await initDesignArtifact(repo, "stays-app", { title: "Stays" })
      expect(init.ok).toBe(true)
      if (!init.ok) return
      await runGit(["add", "."])
      await runGit(["commit", "-q", "-m", "seed design artifact"])

      const lasting = await readLasting(repo, "stays-app")
      expect(lasting.ok).toBe(true)
      if (!lasting.ok) return
      expect(lasting.data.config.kind).toBe("design")
      expect(lasting.data.pages).toEqual([DESIGN_ENTRY])

      const listed = await listLasting(repo)
      expect(listed.some((e) => e.name === "stays-app" && e.ok)).toBe(true)

      const task = {
        dir: join(repo, "docs/plans/t1"),
        runtimeDir: join(home, "t1"),
        repoRoot: repo,
        repoId: "test-repo",
        slug: "t1",
        title: "Test",
      }

      // Real draftOnArtifact with page="design.json" + title/purpose
      const drafted = await draftOnArtifact(task, {
        artifact: "stays-app",
        page: DESIGN_ENTRY,
        title: "Stays draft",
        purpose: "Draft checkout screen",
      })
      expect(drafted.ok).toBe(true)
      if (!drafted.ok) return
      expect(drafted.data.file).toBe("artifacts/stays-app/design.json")

      const draftDir = join(task.dir, "artifacts/stays-app")
      const mutated = await applyOpsToDesignDir(
        draftDir,
        [
          {
            op: "addScreen",
            screen: { id: "scr_new", name: "Checkout", root: { id: "n_c", kind: "stack" } },
          },
        ],
        undefined,
        repo,
      )
      expect(mutated.ok).toBe(true)

      const draft = await readDraft({ dir: task.dir }, "stays-app")
      expect(draft.ok).toBe(true)
      if (!draft.ok) return
      expect(draft.data.pages).toEqual([{ file: DESIGN_ENTRY, page: DESIGN_ENTRY }])

      expect(await changedDraftPages(task, "stays-app")).toEqual([DESIGN_ENTRY])
    } finally {
      await rm(repo, { recursive: true, force: true })
      await rm(home, { recursive: true, force: true })
    }
  })
})
