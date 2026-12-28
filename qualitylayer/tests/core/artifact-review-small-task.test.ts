import { expect, test } from "bun:test"
import { join } from "node:path"
import { reviewArtifact } from "../../src/core/artifact/review.ts"
import { writeConfig } from "../../src/core/config.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import { page, world } from "../helpers/lastingWorld.ts"

// Design review Auto skips small tweaks at the Plan's gate; `artifact review` says the same.
// A task is small when its first look proposed it (profile) or the person chose it (`+small`, the
// App's small-change choice); `-small` keeps the person's full choice.
const cases: { name: string; profile?: "small"; overrides?: string[]; skipped: boolean }[] = [
  { name: "a small task", profile: "small", skipped: true },
  { name: "a full task", skipped: false },
  { name: "a task the person made small", overrides: ["+small"], skipped: true },
  {
    name: "a small task the person kept full",
    profile: "small",
    overrides: ["-small"],
    skipped: false,
  },
]
for (const c of cases) {
  test(`Auto ${c.skipped ? "skips" : "reviews"} a finished draft of ${c.name}`, async () => {
    const w = await world({ offline: true })
    try {
      const repo = await w.repo(`artifact-review-${c.name.replaceAll(" ", "-")}`)
      await writeConfig(repo.ctx, { designReview: "auto" })
      const task = await repo.task("tweak one control")
      await patchReadme(repo.ctx, task, {
        ...(c.profile ? { profile: c.profile } : {}),
        ...(c.overrides ? { overrides: c.overrides } : {}),
      })
      const html = page("Settings", `<main>${"<p>A finished settings row.</p>".repeat(60)}</main>`)
      const reply = await reviewArtifact(
        repo.ctx,
        {
          artifact: "settings",
          file: join(task.dir, "artifacts", "settings.html"),
          html,
          repoRoot: repo.dir,
          runtimeDir: task.runtimeDir,
          task: task.slug,
          revision: "r1",
          views: [],
        },
        { purpose: "One settings row" },
      )
      if (!reply.ok) throw new Error(reply.error.message)
      expect(reply.data.status).toBe(c.skipped ? "off" : "handed")
      if (c.skipped) expect(reply.data.message).toContain("small change")
    } finally {
      await w.cleanup()
    }
  })
}
