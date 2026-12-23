// Changes by task: every file of the diff carries the task that changed it, and a file no task
// names and no deviation explains is "not this task" (another session's commit), kept out of the
// pull request's description.

import { describe, expect, test } from "bun:test"
import { tagChanges } from "../../src/core/review/by-task.ts"
import { parseCards } from "../helpers/cardFiles.ts"
import { FIXTURE_CARDS, largeCards, largeTaskFile } from "../helpers/fixtures.ts"

const outline = parseCards(FIXTURE_CARDS)
const file = (path: string, additions = 3, deletions = 1) => ({
  path,
  status: "M",
  additions,
  deletions,
})
const renamed = (path: string, from: string) => ({ ...file(path), status: "R", from })

describe("tagChanges", () => {
  test("a file a task's Files block names carries that task, grouped under its slice", () => {
    const out = tagChanges({
      files: [file("scripts/build.ts"), file("src/version.ts"), file("tests/version.test.ts")],
      outline,
      commits: [],
      deviations: [],
      fixed: new Set(),
    })
    expect(out.groups.map((g) => [g.n, g.tasks])).toEqual([[1, ["T1"]]])
    expect(out.groups[0]?.files.map((f) => f.tag)).toEqual([
      { kind: "task", tasks: ["T1"] },
      { kind: "task", tasks: ["T1"] },
      { kind: "task", tasks: ["T1"] },
    ])
    expect(out.other).toEqual([])
    expect(out.files).toBe(3)
    expect(out.additions).toBe(9)
    expect(out.removed).toBe(3)
  })

  test("a build commit that ticked a task tags the files it touched, even when the card did not name them", () => {
    const out = tagChanges({
      files: [file("src/extra.ts")],
      outline,
      commits: [{ short: "a1b2c3d", paths: ["src/extra.ts"], tasks: ["T2"] }],
      deviations: [],
      fixed: new Set(),
    })
    expect(out.groups[0]?.files[0]?.tag).toEqual({ kind: "task", tasks: ["T2"] })
  })

  test("a file named in a deviation is decided by the agent, under the task that wrote it", () => {
    const out = tagChanges({
      files: [file("src/shared/print.ts")],
      outline,
      commits: [],
      deviations: [
        { task: "T2", text: "wrote through the existing printer in src/shared/print.ts" },
      ],
      fixed: new Set(),
    })
    expect(out.groups[0]?.files[0]?.tag).toEqual({ kind: "decided", tasks: ["T2"] })
    expect(out.other).toEqual([])
  })
  test("a file in no task's Files, no commit that ticked a task and no deviation is not this task", () => {
    const out = tagChanges({
      files: [file("src/version.ts"), file("site/Tour.tsx"), file("site/tour.css")],
      outline,
      commits: [
        { short: "f653125", paths: ["site/Tour.tsx", "site/tour.css"], tasks: [] },
        { short: "a1b2c3d", paths: ["src/version.ts"], tasks: ["T1"] },
      ],
      deviations: [],
      fixed: new Set(),
    })
    expect(out.other.map((f) => f.path)).toEqual(["site/Tour.tsx", "site/tour.css"])
    expect(out.other[0]?.tag).toEqual({ kind: "other" })
    expect(out.otherCommits).toEqual(["f653125"])
  })

  test("a not-this-task file no commit touched is uncommitted: before the build when the checkout already held it, else during", () => {
    const out = tagChanges({
      files: [
        file("site/Tour.tsx"),
        file(".gitignore"),
        file("skills/post/SKILL.md"),
        file("src/version.ts"),
      ],
      outline,
      commits: [
        { short: "f653125", paths: ["site/Tour.tsx"], tasks: [] },
        { short: "a1b2c3d", paths: ["src/version.ts"], tasks: ["T1"] },
      ],
      deviations: [],
      fixed: new Set(),
      baseline: new Set([".gitignore"]),
    })
    // The commit's file keeps the plain tag; the others say they are not committed.
    expect(out.other.map((f) => [f.path, f.tag])).toEqual([
      ["site/Tour.tsx", { kind: "other" }],
      [".gitignore", { kind: "other", uncommitted: "before" }],
      ["skills/post/SKILL.md", { kind: "other", uncommitted: "during" }],
    ])
    expect(out.otherCommits).toEqual(["f653125"])
  })

  test("a folder in a Files block covers the files under it", () => {
    const folder = parseCards(
      FIXTURE_CARDS.replace("`scripts/build.ts`, `src/version.ts`", "`src/lib/`"),
    )
    const out = tagChanges({
      files: [file("src/lib/deep/a.ts")],
      outline: folder,
      commits: [],
      deviations: [],
      fixed: new Set(),
    })
    expect(out.groups[0]?.files[0]?.tag).toEqual({ kind: "task", tasks: ["T1"] })
  })

  test("in local mode a build commit with no ticks belongs to the slice whose files it touches, helper and test included", () => {
    const out = tagChanges({
      files: [file("src/version.ts"), file("src/version-helpers.ts"), file("site/Tour.tsx")],
      outline,
      commits: [
        { short: "a1b2c3d", paths: ["src/version.ts", "src/version-helpers.ts"], tasks: [] },
        { short: "f653125", paths: ["site/Tour.tsx"], tasks: [] },
      ],
      deviations: [],
      fixed: new Set(),
    })
    expect(out.groups[0]?.files.map((f) => [f.path, f.tag])).toEqual([
      ["src/version.ts", { kind: "task", tasks: ["T1"] }],
      ["src/version-helpers.ts", { kind: "task", tasks: ["T1"] }],
    ])
    expect(out.other.map((f) => f.path)).toEqual(["site/Tour.tsx"])
    // Only the commit that touched no file a task names is another session's.
    expect(out.otherCommits).toEqual(["f653125"])
  })

  test("another build's file on the same branch stays out of the slices and the totals, though its commit shares a file", () => {
    const out = tagChanges({
      files: [file("src/version.ts"), file("src/forecast.ts", 50, 0)],
      outline,
      // The other build's commit ticked nothing here and touched a file this task's card names.
      commits: [{ short: "9e1f00a", paths: ["src/version.ts", "src/forecast.ts"], tasks: [] }],
      deviations: [],
      fixed: new Set(),
      othersOnly: new Set(["src/forecast.ts"]),
    })
    expect(out.groups.flatMap((g) => g.files.map((f) => f.path))).toEqual(["src/version.ts"])
    expect(out.other.map((f) => f.path)).toEqual(["src/forecast.ts"])
  })

  test("once commit slice has recorded this task's commits, a stranger's commit hands no file to a slice", () => {
    const out = tagChanges({
      files: [file("src/version-helpers.ts"), file("src/forecast.ts"), file("src/stamp.ts")],
      outline,
      commits: [
        // This task's own slice commit, recorded by its hash.
        { short: "a1b2c3d", paths: ["src/version.ts", "src/version-helpers.ts"], tasks: [] },
        // Another build's commit: it shares src/version.ts, which this task's card names.
        {
          short: "9e1f00a",
          paths: ["src/version.ts", "src/forecast.ts", "src/stamp.ts"],
          tasks: [],
        },
      ],
      deviations: [],
      fixed: new Set(),
      ownCommits: ["a1b2c3d4e5f60718293a4b5c6d7e8f9012345678"],
    })
    expect(out.groups.flatMap((g) => g.files.map((f) => f.path))).toEqual([
      "src/version-helpers.ts",
    ])
    expect(out.other.map((f) => f.path)).toEqual(["src/forecast.ts", "src/stamp.ts"])
    expect(out.otherCommits).toEqual(["9e1f00a"])
  })

  test("a file one of the agent's commits also touched is not another session's, even beside a stranger's commit", () => {
    const out = tagChanges({
      files: [file("src/version.ts"), file("src/shared.ts")],
      outline,
      commits: [
        { short: "a1b2c3d", paths: ["src/version.ts", "src/shared.ts"], tasks: [] },
        { short: "f653125", paths: ["src/shared.ts"], tasks: [] },
      ],
      deviations: [],
      fixed: new Set(),
    })
    expect(out.other).toEqual([])
    expect(out.otherCommits).toEqual([])
  })

  test("a renamed file keeps its old path: a card that names the old one still owns it", () => {
    const out = tagChanges({
      files: [renamed("src/lib/version.ts", "src/version.ts")],
      outline,
      commits: [],
      deviations: [],
      fixed: new Set(),
    })
    expect(out.groups[0]?.files[0]?.tag).toEqual({ kind: "task", tasks: ["T1"] })
    expect(out.other).toEqual([])
  })

  test("a deviation that names a file by its basename decides it when only one file of the diff has that name", () => {
    const text = "wrote through the existing printer in print.ts"
    const one = tagChanges({
      files: [file("src/shared/print.ts")],
      outline,
      commits: [],
      deviations: [{ task: "T2", text }],
      fixed: new Set(),
    })
    expect(one.groups[0]?.files[0]?.tag).toEqual({ kind: "decided", tasks: ["T2"] })
    const two = tagChanges({
      files: [file("src/shared/print.ts"), file("site/print.ts")],
      outline,
      commits: [],
      deviations: [{ task: "T2", text }],
      fixed: new Set(),
    })
    expect(two.other.map((f) => f.path)).toEqual(["src/shared/print.ts", "site/print.ts"])
  })
})
describe("a large build", () => {
  // 20 slices of 3 tasks, 3 files each, on a branch where other sessions committed 2000 files:
  // one commit of all of them and 40 small ones. Meeting every file against every commit and every
  // task's Files once per file took over half a minute on such a task; the App waited for it.
  const SLICES = 20
  const TASKS = 3
  const OTHER = 2000

  test("its diff is split by task, each file tagged as before", () => {
    const large = parseCards(largeCards(SLICES, TASKS))
    const own = large.slices.flatMap((s) => s.tasks.flatMap((t) => t.files))
    const others = Array.from({ length: OTHER }, (_, i) => `vendor/pkg-${i % 50}/other-${i}.ts`)
    const commits = [
      { short: "b1", paths: own, tasks: large.slices.flatMap((s) => s.tasks.map((t) => t.id)) },
      { short: "o0", paths: others, tasks: [] },
      ...Array.from({ length: 40 }, (_, c) => ({
        short: `o${c + 1}`,
        paths: others.slice(c * 50, c * 50 + 50),
        tasks: [],
      })),
    ]
    const deviations = Array.from({ length: 30 }, (_, d) => ({
      task: `T${d + 1}`,
      text: `kept the helper in ${largeTaskFile(1, 1, 1)} beside lib/shared-${d}.ts (tactical)`,
    }))

    const out = tagChanges({
      files: [...own, ...others].map((path) => file(path)),
      outline: large,
      commits,
      deviations,
      fixed: new Set(),
    })

    expect(out.groups.map((g) => g.n)).toEqual(Array.from({ length: SLICES }, (_, i) => i + 1))
    expect(out.groups.reduce((sum, g) => sum + g.files.length, 0)).toBe(own.length)
    expect(out.groups[0]?.tasks).toEqual(["T1", "T2", "T3"])
    expect(out.other.length).toBe(OTHER)
    expect(out.otherCommits.length).toBe(41)
    expect(out.files).toBe(own.length + OTHER)
  })
})

// The workflow's own change has no range base by design: Review still splits it by task, and
// "fixed after feedback" comes only from the task's own recorded commits.
describe("changesByTask on the workflow's own change", () => {
  const owned = async () => {
    const { world } = await import("../helpers/lastingWorld.ts")
    const { recordSliceCommit } = await import("../../src/core/git/build-start.ts")
    const { workflowChanges, workflowChangesView } = await import(
      "../../src/core/git/workflow-changes.ts"
    )
    const w = await world()
    const repo = await w.repo("by-task-owned")
    await repo.write({ "seed.txt": "seed\n" })
    const base = await repo.commit("base")
    const task = await repo.task("owned grouping")
    const own = async (files: Record<string, string>, message: string) => {
      await repo.write(files)
      const sha = await repo.commit(message)
      await recordSliceCommit(repo.ctx, task, sha)
      return sha
    }
    const view = async () =>
      workflowChangesView(await workflowChanges(repo.ctx, task, { current: false }))
    return { w, repo, task, own, view, base }
  }

  test("a change without a base that is not the workflow's own stays ungrouped", async () => {
    const { changesByTask } = await import("../../src/core/review/by-task.ts")
    const f = await owned()
    try {
      const legacy = { base: null, head: null, files: [], commits: [], uncommitted: [], diff: "" }
      expect(
        await changesByTask(f.repo.ctx, f.task, legacy as never, parseCards(FIXTURE_CARDS), ""),
      ).toBeNull()
    } finally {
      await f.w.cleanup()
    }
  })

  test("the workflow's own change is split with its counts, though its base is null", async () => {
    const { changesByTask } = await import("../../src/core/review/by-task.ts")
    const f = await owned()
    try {
      await f.own({ "src/a.ts": "one\ntwo\n", "src/b.ts": "three\n" }, "own work")
      const view = await f.view()
      expect(view.base).toBeNull()
      const byTask = await changesByTask(f.repo.ctx, f.task, view as never, null, "")
      expect(byTask).not.toBeNull()
      expect(byTask?.files).toBe(2)
      expect(byTask?.additions).toBe(3)
      expect(byTask?.other.map((file) => file.path).sort()).toEqual(["src/a.ts", "src/b.ts"])
    } finally {
      await f.w.cleanup()
    }
  })

  test("fixed after feedback counts only the task's own commits made after it", async () => {
    const { changesByTask } = await import("../../src/core/review/by-task.ts")
    const { appendEvent } = await import("../../src/core/task/store.ts")
    const f = await owned()
    try {
      await f.own({ "src/before.ts": "before\n" }, "own, before the feedback")
      // Commit dates are whole seconds: the feedback sits strictly between the two own commits.
      await Bun.sleep(1100)
      const sent = Date.now()
      await appendEvent(f.repo.ctx, f.task, {
        ts: sent,
        event: "gate_decided",
        target: "final",
        decision: "changes",
      })
      await Bun.sleep(1100)
      await f.own({ "src/after.ts": "after\n" }, "own, after the feedback")
      // Another session's commit after the feedback, never registered for this task.
      await f.repo.write({ "src/unrelated.ts": "theirs\n" })
      await f.repo.commit("another session")
      const byTask = await changesByTask(f.repo.ctx, f.task, (await f.view()) as never, null, "")
      expect(byTask?.fixes.map((file) => file.path)).toEqual(["src/after.ts"])
      const all = [
        ...(byTask?.fixes ?? []),
        ...(byTask?.other ?? []),
        ...(byTask?.groups.flatMap((group) => group.files) ?? []),
      ].map((file) => file.path)
      expect(all).toContain("src/before.ts")
      expect(all).not.toContain("src/unrelated.ts")
      const { changes } = await import("../../src/core/git/changes.ts")
      const branch = await changes(f.repo.ctx, f.repo.dir, f.base)
      const legacy = await changesByTask(f.repo.ctx, f.task, branch, null, "")
      expect(legacy?.fixes.map((file) => file.path)).toEqual(["src/after.ts"])
      expect(legacy?.other.map((file) => file.path)).toContain("src/unrelated.ts")
    } finally {
      await f.w.cleanup()
    }
  })
})
