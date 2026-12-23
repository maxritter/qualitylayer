import { expect, test } from "bun:test"
import { forTask, resolveWorkflowEffects } from "../../src/main-dispatch.ts"
import { world } from "../helpers/lastingWorld.ts"

test("reading a task's artifacts never supplies an agent heartbeat", async () => {
  const w = await world()
  try {
    const repo = await w.repo("passive")
    const task = await repo.task("No agent")
    const ctx = forTask(repo.ctx, task.slug)
    for (const name of [
      "list",
      "open",
      "context",
      "inspect",
      "pull",
      "export",
      "history",
      "shot",
      "check",
      "canvas",
      "tokens",
      "comments",
    ]) {
      expect(
        (await resolveWorkflowEffects(ctx, "artifact", [name, "cart"])).workflowEffects,
        name,
      ).toBe(false)
    }
    expect((await resolveWorkflowEffects(ctx, "artifact", ["show", "cart"])).workflowEffects).toBe(
      true,
    )
    for (const [command, ...args] of [
      ["need", "list"],
      ["instructions", "list"],
      ["review", "threads"],
      ["pr", "read"],
    ] as const) {
      expect((await resolveWorkflowEffects(ctx, command, [...args])).workflowEffects).toBe(false)
    }
  } finally {
    await w.cleanup()
  }
})
