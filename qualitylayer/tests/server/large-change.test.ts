// The task of a large change while its parts are built as tasks of their own.

import { afterAll, expect, test } from "bun:test"
import { changeBoard } from "../../src/core/board/actions.ts"
import { addIdeas, readIdeas } from "../../src/core/board/ideas-file.ts"
import { resolveTaskAttention } from "../../src/core/interaction-shell/attention.ts"
import { liveRow, shellStatus } from "../../src/core/interaction-shell/status.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import { taskSummary } from "../../src/server/api-summary.ts"
import { type World, world } from "../helpers/lastingWorld.ts"

let made: World | undefined
afterAll(() => made?.cleanup())

test("a large change says how many parts shipped, and its ended session calls nobody while they go on", async () => {
  made = await world()
  const repo = await made.repo("payments")
  const whole = await repo.task("Move to the new bank")
  const id = `${repo.ref.id}~${whole.slug}`
  await changeBoard(repo.ctx, repo.ref, { op: "link-task", ref: id }, { name: "You" })
  const parts = "- { title: Speak to it, partOf: B-1 }\n- { title: Write to both, partOf: B-1 }"
  await addIdeas(repo.ctx, repo.ref, readIdeas(parts), { name: "codex" })
  await patchReadme(repo.ctx, whole, { stage: "implement" })
  const read = await taskSummary(repo.ctx, id)
  if (!read.ok) throw Error(read.error.message)
  const { largeChange } = read.data
  expect(largeChange).toEqual({ shipped: 0, of: 2 })

  const now = Date.now()
  const signals = {
    ...{ agent: "codex", tool: null, transcript: now - 60_000, cli: null, question: null },
    ...{ hook: null, process: "gone" as const, stoppedAt: now - 30_000, end: null, agents: [] },
  }
  const live = { needs: [], refusal: null, question: null, signals }
  const ended = { ...read.data, action: null, live }
  expect(shellStatus(ended, now)).toMatchObject({ state: "working", doing: "0 of 2 shipped" })
  expect(liveRow(ended, now)?.line).toBe("0 of 2 shipped")
  expect(resolveTaskAttention(ended, now)).toBeNull()
  // Once all have shipped its agent has the result to show, so that it stopped counts again.
  expect(shellStatus({ ...ended, largeChange: { shipped: 2, of: 2 } }, now).state).toBe("stopped")
})
