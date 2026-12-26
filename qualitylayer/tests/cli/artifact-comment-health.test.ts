// Old task-artifact threads stay readable: `artifact comments` still reports `anchor: "missing"` and
// `written: "earlier"` for them. Standalone (project) artifact feedback is retired.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { currentArtifactRevision } from "../../src/core/artifact/agent-context.ts"
import { addArtifactThread } from "../../src/core/artifact/feedback.ts"
import { page, type World, world } from "../helpers/lastingWorld.ts"

let fixture: World
beforeAll(async () => {
  fixture = await world({ offline: true })
})
afterAll(async () => {
  await fixture?.cleanup()
})

async function run(repo: Awaited<ReturnType<World["repo"]>>, ...args: string[]) {
  const result = await artifactCmd(repo.ctx, args)
  if (!result.ok) throw new Error(result.error.message)
  return result.data as Record<string, unknown>
}

test("a project artifact takes no comment: standalone feedback is retired", async () => {
  const repo = await fixture.repo("retired")
  await run(repo, "new", "model", "--project")
  const refused = await artifactCmd(repo.ctx, ["comments", "model", "--project"])
  expect(refused.ok).toBe(false)
  if (!refused.ok) expect(refused.error.message).toContain("retired")
})

test("on a task artifact a comment on a removed section is reported missing; one from an older revision, earlier", async () => {
  const repo = await fixture.repo("anchors")
  const task = await repo.task("Anchor health")
  const file = "artifacts/model.html"
  const path = join(task.dir, file)
  await Bun.write(
    path,
    page(
      "Model",
      '<section id="hero" data-screen-label="Hero"><h1>Hero</h1></section><section id="pricing" data-screen-label="Pricing"><h2>Pricing</h2></section>',
    ),
  )
  const holder = { runtimeDir: task.runtimeDir }
  const home = {
    scope: "task" as const,
    dir: task.dir,
    runtimeDir: holder.runtimeDir,
  }
  const entry = { file, name: "model", path, showMe: false }
  const now = (await currentArtifactRevision(repo.ctx, home, entry)) as string
  expect(now).toMatch(/^[0-9a-f]{64}$/)
  const add = (remark: string, section: string, artifactRevision: string) =>
    addArtifactThread(repo.ctx, holder, file, {
      remark,
      spot: { x: 1, y: 2, section },
      artifactRevision,
    })
  await add("Hero is fine", "hero", now)
  await add("Pricing is wrong", "pricing", now)
  await add("Older hero note", "hero", "a".repeat(64))

  const ctx = {
    ...repo.ctx,
    env: {
      ...repo.ctx.env,
      get: (key: string) => (key === "QUALITYLAYER_TASK" ? task.slug : repo.ctx.env.get(key)),
    },
  }
  const read = async () => {
    const result = await artifactCmd(ctx, ["comments", "model"])
    if (!result.ok) throw new Error(result.error.message)
    return result.data
  }
  type Reply = {
    comments: { remark: string; anchor?: string; written?: string }[]
    then_do: string
  }
  const before = (await read()) as unknown as Reply
  const by = (remark: string) => before.comments.find((c) => c.remark === remark)
  expect(by("Hero is fine")).not.toHaveProperty("anchor")
  expect(by("Hero is fine")).not.toHaveProperty("written")
  expect(by("Older hero note")).toMatchObject({ written: "earlier" })
  expect(by("Older hero note")).not.toHaveProperty("anchor")
  expect(before.then_do).toContain("written")

  // Removing the pricing section orphans its comment, and every comment is now from an earlier revision.
  await Bun.write(
    path,
    page("Model", '<section id="hero" data-screen-label="Hero"><h1>Hero</h1></section>'),
  )
  const after = (await read()) as unknown as Reply
  const pricing = after.comments.find((c) => c.remark === "Pricing is wrong")
  expect(pricing).toMatchObject({ anchor: "missing", written: "earlier" })
  expect(after.comments.find((c) => c.remark === "Hero is fine")).not.toHaveProperty("anchor")
  expect(after.then_do).toContain('anchor "missing"')
  expect(after.then_do).toContain("ask the person")
})
