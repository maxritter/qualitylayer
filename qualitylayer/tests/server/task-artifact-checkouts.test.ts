import { expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { cp, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { artifactPage, taskArtifacts } from "../../src/server/artifacts.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("task artifacts remain visible and readable when the agent drew them in another registered checkout", async () => {
  const repo = await tmpRepo()
  try {
    const made = await repo.run(["task", "start", "Teams integration"], {})
    const ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
    const ref = await resolveRepo(ctx)
    if (!ref.ok) throw new Error("no repo")
    const task = await loadTask(ctx, ref.data, made.json.task as string)
    if (task === null) throw new Error("no task")
    const checkout = join(repo.root, "agent-checkout")
    const dir = join(checkout, "docs/plans", task.slug)
    await cp(task.dir, dir, { recursive: true })
    await mkdir(join(dir, "artifacts"), { recursive: true })
    await Bun.write(
      join(dir, "artifacts/teams-settings.html"),
      "<!doctype html><title>Teams settings</title><p>Company connection</p>",
    )
    await Bun.write(
      join(dir, "artifacts/teams-message.html"),
      "<!doctype html><title>Teams message</title><p>Notification</p>",
    )
    await Promise.all(
      Array.from({ length: 30 }, (_, n) =>
        Bun.write(
          join(checkout, "docs/artifacts", `repository-surface-${n + 1}.html`),
          `<!doctype html><title>Repository surface ${n + 1}</title><p>Another surface</p>`,
        ),
      ),
    )
    await Bun.write(
      join(checkout, "docs/plans/another-task/artifacts/unrelated.html"),
      "<!doctype html><title>Another task</title><p>Unrelated</p>",
    )
    const registry = join(ctx.home, "projects", ref.data.id, "project.json")
    const project = await Bun.file(registry).json()
    await Bun.write(registry, JSON.stringify({ ...project, paths: [task.repoRoot, checkout] }))
    const id = `${ref.data.id}~${task.slug}`
    const list = await taskArtifacts(ctx, id)
    expect(list.ok).toBe(true)
    if (!list.ok) throw new Error("not listed")
    expect(list.data.task.map((d) => d.file).sort()).toEqual([
      "artifacts/teams-message.html",
      "artifacts/teams-settings.html",
    ])
    const page = await artifactPage(ctx, "task", id, "artifacts/teams-settings.html")
    expect(page.ok).toBe(true)
    if (page.ok) expect(page.data.html).toContain("Company connection")
  } finally {
    repo.cleanup()
  }
})
