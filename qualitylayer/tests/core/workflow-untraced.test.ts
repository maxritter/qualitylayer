// Code review for an agent that sends no edit hooks: the files Verify counts are shown apart, as files
// QualityLayer cannot trace, and nothing says that the task made them.
import { expect, test } from "bun:test"
import { recordBuildStart } from "../../src/core/git/build-start.ts"
import { noteToolHook, recordEdits } from "../../src/core/git/session-edits.ts"
import { workingTreeDiffSummary } from "../../src/core/git/verify-range.ts"
import { scopeWalkthrough, workflowChanges } from "../../src/core/git/workflow-changes.ts"
import { patchReadme, type Task } from "../../src/core/task/store.ts"
import { world } from "../helpers/lastingWorld.ts"
import { walkthroughView } from "../helpers/walkthroughView.ts"

type World = Awaited<ReturnType<typeof world>>
type Repo = Awaited<ReturnType<World["repo"]>>

const reviewed = (repo: Repo, task: Task, path?: string) =>
  workflowChanges(repo.ctx, task, {
    browse: true,
    untraced: true,
    ...(path ? { page: { path } } : { metadata: true }),
  })

const paths = (files: { path: string; untraced?: true }[]) =>
  files.map((file) => `${file.path}${file.untraced ? " untraced" : ""}`).sort()

/** A task in Verify whose build began on `draft.txt` already changed. */
async function built(w: World) {
  const repo = await w.repo("untraced")
  await repo.write({ "src/a.ts": "one\n", "draft.txt": "mine\n", "gone.ts": "x\n" })
  const base = await repo.commit("base")
  const task = { ...(await repo.task("no hooks")), stage: "verify" as const }
  await patchReadme(repo.ctx, task, { base, base_ref: "main", stage: "verify" })
  await repo.write({ "draft.txt": "mine, before the build\n" })
  await recordBuildStart(repo.ctx, task)
  await repo.write({ "src/a.ts": "two\n", "src/new.ts": "new\n" })
  return { repo, task, base }
}

test("without hooks the files Verify counts are reviewed as untraced, in no slice and no total", async () => {
  const w = await world()
  try {
    const { repo, task, base } = await built(w)
    const plain = await workflowChanges(repo.ctx, task, { metadata: true, browse: true })
    expect(plain.files).toEqual([])
    const projection = await reviewed(repo, task)
    expect(paths(projection.files)).toEqual(["src/a.ts untraced", "src/new.ts untraced"])
    const counted = (await workingTreeDiffSummary(repo.ctx, task.repoRoot, base)).allFiles
    expect(counted).toEqual(expect.arrayContaining(["src/a.ts", "src/new.ts"]))
    // What was changed before the build and not since stays named as such, never as this build's.
    expect(projection.pending.map((entry) => entry.path)).toContain("draft.txt")
    expect(projection.workingFiles).toEqual([])
    const page = await reviewed(repo, task, "src/a.ts")
    expect(page.page?.diff).toContain("-one")
    expect(page.page?.diff).toContain("+two")
    // A card that names the file does not make it the task's.
    const view = scopeWalkthrough(walkthroughView(), projection, [
      { n: 1, id: "T1", files: ["src/a.ts"] },
    ])
    expect(view.untraced?.map((file) => file.path)).toEqual(["src/a.ts", "src/new.ts"])
    expect([...view.slices.flatMap((slice) => slice.files), ...view.decided]).toEqual([])
    expect(view.totals.files).toBe(0)
  } finally {
    await w.cleanup()
  }
})

test("beside the build's own commits, the files left uncommitted are still shown", async () => {
  const w = await world()
  try {
    const { repo, task } = await built(w)
    await repo.git("add", "src")
    await repo.git("commit", "-q", "-m", "the build's commit")
    await repo.write({ "src/late.ts": "late\n" })
    expect(paths((await reviewed(repo, task)).files)).toEqual([
      "src/a.ts",
      "src/late.ts untraced",
      "src/new.ts",
    ])
  } finally {
    await w.cleanup()
  }
})

test("another task's edits stay out, and an edit no hook could read stays shown beside the traced ones", async () => {
  const w = await world()
  try {
    const { repo, task } = await built(w)
    const edit = (key: string, slug: string, path: string) =>
      recordEdits(repo.ctx, { repo: repo.ref, key, task: slug, cwd: repo.dir, paths: [path] })
    await repo.write({ "other.ts": "theirs\n" })
    await edit("session-b", "another-task", "other.ts")
    expect(paths((await reviewed(repo, task)).files)).toEqual([
      "src/a.ts untraced",
      "src/new.ts untraced",
    ])
    await edit("session-a", task.slug, "src/a.ts")
    expect(paths((await reviewed(repo, task)).files)).toEqual(["src/a.ts", "src/new.ts untraced"])
    await noteToolHook(repo.ctx, task.runtimeDir, "session-a", "pre")
    await noteToolHook(repo.ctx, task.runtimeDir, "session-a", "post")
    expect(paths((await reviewed(repo, task)).files)).toEqual(["src/a.ts", "src/new.ts untraced"])
  } finally {
    await w.cleanup()
  }
})
