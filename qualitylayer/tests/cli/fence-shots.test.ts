import { afterEach, beforeAll, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { join } from "node:path"
import { projectArtifactsRuntime } from "../../src/core/artifact/store.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { briefFor } from "../../src/core/review/cross.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome } from "../../src/server/render.ts"
import { keepRequest, replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo | undefined
beforeAll(ensureBuilt)
afterEach(() => repo?.cleanup())

const withFence = (source: string) =>
  TASK_PLAN.replace(
    "## Approach",
    `## Interface\n\n\`\`\`wireframe\n${source}\n\`\`\`\n\n## Approach`,
  )

/** The Plan and its agents' file written over what `task start` wrote, its frontmatter and request kept. */
async function writePlan(dir: string, plan: string): Promise<void> {
  const path = join(dir, "01-plan.md")
  await Bun.write(path, replaceBody(await Bun.file(path).text(), plan))
  const agents = join(dir, "agents/01-plan.md")
  await Bun.write(agents, keepRequest(await Bun.file(agents).text(), TASK_PLAN_AGENTS))
}

test.skipIf(findChrome((name) => process.env[name]) === null)(
  "plan draft captures each task's named fence and invalidates its old digest",
  async () => {
    repo = await tmpRepo()
    await Bun.write(
      join(repo.home, ".qualitylayer", "config.json"),
      JSON.stringify({ secondOpinion: { enabled: false } }),
    )
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const ref = await resolveRepo(ctx)
    if (!ref.ok) throw new Error(ref.error.message)
    const sources = ["First settings", "Second settings"].map(
      (text) => `name: settings\nsurface: browser\n\n<div class="screen"><h1>${text}</h1></div>`,
    )
    const shots: string[] = []
    for (const [index, source] of sources.entries()) {
      const started = await repo.run(
        ["task", "start", `settings ${index}`, "--title", `Settings ${index}`],
        { env: { QUALITYLAYER_SESSION: `fence-${index}` } },
      )
      expect(started.json.ok).toBe(true)
      const slug = String(started.json.task)
      const dir = join(repo.repo, "docs", "plans", slug)
      await writePlan(dir, withFence(source))
      const drafted = await repo.run(["plan", "draft"], {
        env: { QUALITYLAYER_SESSION: `fence-${index}` },
      })
      expect(drafted.json).toMatchObject({ ok: true, drafted: true })
      const digest = createHash("sha256").update(source).digest("hex").slice(0, 12)
      const shot = join(
        projectArtifactsRuntime(ctx, ref.data.id),
        "shots",
        `fence-${slug}-settings-${digest}-light-900.png`,
      )
      expect(await Bun.file(shot).exists()).toBe(true)
      expect([...new Uint8Array(await Bun.file(shot).arrayBuffer()).slice(0, 8)]).toEqual([
        137, 80, 78, 71, 13, 10, 26, 10,
      ])
      const task = await loadTask(ctx, ref.data, slug)
      if (task === null) throw new Error("Task is missing")
      const brief = await briefFor(ctx, task, "plan")
      expect(brief).toContain(shot)
      for (const previous of shots) expect(brief).not.toContain(previous)
      shots.push(shot)
      await writePlan(dir, withFence(source.replace("settings", "preferences")))
      expect(await briefFor(ctx, task, "plan")).not.toContain(shot)
    }
  },
)

test("without Chrome plan draft leaves an honest source-only reviewer brief", async () => {
  repo = await tmpRepo()
  repo.env.QUALITYLAYER_CHROME = "none"
  await Bun.write(
    join(repo.home, ".qualitylayer", "config.json"),
    JSON.stringify({ secondOpinion: { enabled: false } }),
  )
  const started = await repo.run([
    "task",
    "start",
    "offline settings",
    "--title",
    "Offline settings",
  ])
  expect(started.json.ok).toBe(true)
  const slug = String(started.json.task)
  const dir = join(repo.repo, "docs", "plans", slug)
  await writePlan(
    dir,
    withFence('name: settings\nsurface: browser\n\n<div class="screen">Settings</div>'),
  )
  expect((await repo.run(["plan", "draft"])).json).toMatchObject({ ok: true, drafted: true })
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const task = await loadTask(ctx, ref.data, slug)
  if (task === null) throw new Error("Task is missing")
  expect(await briefFor(ctx, task, "plan")).toContain("no picture; read the fence source")
})
