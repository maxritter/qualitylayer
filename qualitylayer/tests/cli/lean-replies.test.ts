import { expect, test } from "bun:test"
import { join } from "node:path"
import { withBriefFiles } from "../../src/core/briefs.ts"
import { served } from "../../src/core/next/reply.ts"
import { brief, INLINE_REPLY_LIMIT } from "../../src/core/next.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, patchReadme } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

async function plannedTask(session: string) {
  const mem = memCtx({ env: { QUALITYLAYER_SESSION: session } })
  const resolved = await resolveRepo(mem.ctx)
  if (!resolved.ok) throw new Error(resolved.error.message)
  const task = await createTask(mem.ctx, resolved.data, "Add the version flag")
  await patchReadme(mem.ctx, task, { stage: "plan" })
  return { ctx: mem.ctx, task }
}

test("a reply that fits is inline; the step's text is not a file", async () => {
  const { ctx, task } = await plannedTask("inline-plan")
  const reply = await served(ctx, {
    task: task.slug,
    phase: "plan",
    instructions: "Read the current Plan.",
  })
  if (!reply.ok) throw new Error(reply.error.message)
  expect(reply.data.instructions_ref).toBeUndefined()
  expect(typeof reply.data.instructions).toBe("string")
  expect(JSON.stringify(reply.data).length).toBeLessThanOrEqual(INLINE_REPLY_LIMIT)
})

test("an oversized step text goes to a file in the managed grant, and a manual session's stays in the task", async () => {
  const { ctx, task } = await plannedTask("managed-plan")
  // The person's instructions make the step's text too long to show in a reply.
  await ctx.fs.mkdir(ctx.home)
  await ctx.fs.writeFile(join(ctx.home, "instructions.md"), `${"Mine. ".repeat(2000)}\n`)
  const grant = "/home/runs/planner-only/briefs"
  const managed = { ...ctx, managedBriefsDir: grant }
  const replies = await Promise.all([brief(managed, "plan"), brief(managed, "plan")])
  const refs = replies.map((reply) => {
    if (!reply.ok) throw new Error(reply.error.message)
    expect(JSON.stringify(reply.data).length).toBeLessThanOrEqual(INLINE_REPLY_LIMIT)
    return String(reply.data.instructions_ref)
  })
  for (const ref of refs) expect(ref).toStartWith(`${grant}/phase-`)
  expect(refs[0]).toBe(refs[1])
  const filed = await ctx.fs.readFile(String(refs[0]))
  expect(filed).toContain("Mine.")

  const [helper] = await withBriefFiles(managed, task, [
    {
      role: "research",
      id: "own-helper",
      when: "start",
      brief: "Only this task's generated research input.",
      fallback: "Read the code.",
    },
  ])
  expect(helper?.brief_file).toBe(`${grant}/own-helper.md`)
  expect(await ctx.fs.readFile(String(helper?.brief_file))).toContain("Only this task")

  const manual = await brief(ctx, "plan")
  if (!manual.ok) throw new Error(manual.error.message)
  expect(String(manual.data.instructions_ref)).toStartWith(`${task.runtimeDir}/briefs/`)
})

test("a normal full Plan reply uses the brief file before native tool output is clipped", async () => {
  const { ctx } = await plannedTask("normal-plan-file")
  const reply = await brief(ctx, "plan")
  if (!reply.ok) throw new Error(reply.error.message)
  expect(typeof reply.data.instructions_ref).toBe("string")
  expect(JSON.stringify(reply.data).length).toBeLessThanOrEqual(INLINE_REPLY_LIMIT)
  // The Plan file holds its template's guidance until it is written: the template comes with it.
  expect(reply.data.existing).toBeUndefined()
  expect(typeof reply.data.template).toBe("string")
  const text = await ctx.fs.readFile(String(reply.data.instructions_ref))
  expect(text.length).toBeGreaterThan(0)
  // Asked again, the brief is paid once: the reply names a file with the same text.
  const again = await brief(ctx, "plan")
  if (!again.ok) throw new Error(again.error.message)
  expect(JSON.stringify(again.data).length).toBeLessThanOrEqual(INLINE_REPLY_LIMIT)
  expect((await ctx.fs.readFile(String(again.data.instructions_ref))).length).toBeGreaterThan(0)
  expect(again.data.then_do).toBe(reply.data.then_do)
})
