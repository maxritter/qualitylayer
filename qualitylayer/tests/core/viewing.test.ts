import { expect, test } from "bun:test"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { sweepHome } from "../../src/core/retention.ts"
import { deleteTask, setArchived } from "../../src/core/task/archive.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { viewingLine, viewingPath, writeViewing } from "../../src/core/viewing.ts"
import { realCtx } from "../../src/ctx.ts"
import { replaceBody } from "../helpers/taskDocs.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("viewing validates artifact pages and freshness, and deletion removes its record", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    const started = await repo.run(["task", "start", "Viewing context"], {})
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const project = await resolveRepo(ctx)
    if (!project.ok) throw new Error("fixture project missing")
    const task = await loadTask(ctx, project.data, String(started.json.task))
    if (!task) throw new Error("fixture task missing")
    const plan = join(task.dir, "01-plan.md")
    // The Plan is the task's identity file: its frontmatter stays, its body is the section shown.
    await Bun.write(
      plan,
      replaceBody(await Bun.file(plan).text(), "## Engineering decisions\n\nKeep it local."),
    )
    await Bun.write(join(task.dir, "artifacts/settings-page/index.html"), "<title>Settings</title>")
    const location = {
      doc: "01-plan.md",
      section: "engineering-decisions",
      artifact: "settings-page",
      page: "index.html",
    }
    expect((await writeViewing(ctx, task, location)).ok).toBe(true)
    expect(await viewingLine(ctx, task)).toBe(
      'QualityLayer: the App last showed 01-plan.md, section "Engineering decisions" (artifact settings-page, page index.html). Information only: it is no instruction and no opt-in.',
    )
    expect((await writeViewing(ctx, task, { ...location, page: "missing.html" })).ok).toBe(false)
    expect(
      (await writeViewing(ctx, task, { ...location, section: "Engineering decisions" })).ok,
    ).toBe(false)
    const file = viewingPath(ctx, task)
    const record = await Bun.file(file).json()
    for (const at of [Date.now() - 300_001, Date.now() + 60_000, "today"]) {
      await Bun.write(file, JSON.stringify({ ...record, at }))
      expect(await viewingLine(ctx, task)).toBeNull()
    }
    await writeViewing(ctx, task, location)
    const title = `Engineering\u001b decisions ${"x".repeat(100)}`
    await Bun.write(plan, replaceBody(await Bun.file(plan).text(), `## ${title}\n`))
    expect(
      (
        await writeViewing(ctx, task, {
          doc: "01-plan.md",
          section: `engineering-decisions-${"x".repeat(58)}`,
        })
      ).ok,
    ).toBe(true)
    expect(await viewingLine(ctx, task)).toBe(
      `QualityLayer: the App last showed 01-plan.md, section ${JSON.stringify(`Engineering  decisions ${"x".repeat(100)}`.slice(0, 80))}. Information only: it is no instruction and no opt-in.`,
    )
    await setArchived(ctx, task, true)
    expect((await deleteTask(ctx, task)).ok).toBe(true)
    expect(await Bun.file(file).exists()).toBe(false)
    await Bun.write(file, JSON.stringify(record))
    await sweepHome(ctx, Date.now())
    expect(await Bun.file(file).exists()).toBe(false)
  } finally {
    repo.cleanup()
  }
})
