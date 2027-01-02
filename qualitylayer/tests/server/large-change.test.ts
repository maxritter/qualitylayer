// The task of a large change while its parts are built as tasks of their own.

import { afterAll, expect, test } from "bun:test"
import { join } from "node:path"
import { doneCmd } from "../../src/cli/commands/done.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { changeBoard } from "../../src/core/board/actions.ts"
import { addIdeas, readIdeas } from "../../src/core/board/ideas-file.ts"
import { transact } from "../../src/core/board/store.ts"
import { resolveTaskAttention } from "../../src/core/interaction-shell/attention.ts"
import { liveRow, shellStatus } from "../../src/core/interaction-shell/status.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import { taskDetail } from "../../src/server/api-detail.ts"
import { postGate } from "../../src/server/api-gates.ts"
import { taskSummary } from "../../src/server/api-summary.ts"
import { type World, world } from "../helpers/lastingWorld.ts"
import {
  approve,
  cleanWorlds,
  draw,
  HTML,
  world as stopWorld,
  unwrap,
} from "../helpers/stopWorld.ts"
import { replaceBody, TASK_PLAN } from "../helpers/taskDocs.ts"

let made: World | undefined
afterAll(() => Promise.all([made?.cleanup(), cleanWorlds()]))

const PARTS = "- { title: Speak to it, partOf: B-1 }\n- { title: Write to both, partOf: B-1 }"

test("a large change says how many parts shipped, and its ended session calls nobody while they go on", async () => {
  made = await world()
  const repo = await made.repo("payments")
  const whole = await repo.task("Move to the new bank")
  const id = `${repo.ref.id}~${whole.slug}`
  await changeBoard(repo.ctx, repo.ref, { op: "link-task", ref: id }, { name: "You" })
  await addIdeas(repo.ctx, repo.ref, readIdeas(PARTS), { name: "codex" })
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

test("a large change reaches its final approval only once each part shipped or was dropped with a reason", async () => {
  const w = await stopWorld()
  const start = ["Move to the new bank", "--factory", "ql/large-change", "--app"]
  const { task: slug } = unwrap(await startTaskCmd(w.ctx, start)) as { task: string }
  const id = `${w.repo.id}~${slug}`
  const plan = join((await w.load(slug)).dir, "01-plan.md")
  const agreed = TASK_PLAN.replace("`bun test`", "`true`")
  await Bun.write(plan, replaceBody(await Bun.file(plan).text(), agreed))
  await changeBoard(w.ctx, w.repo, { op: "link-task", ref: id }, { name: "You" })
  await addIdeas(w.ctx, w.repo, readIdeas(PARTS), { name: "codex" })
  await approve(w, slug)
  const ship = (part: string, state: "shipped" | "scheduled") =>
    transact(w.ctx, w.repo, async (db) => {
      for (const card of db.cards) if (card.id === part) card.state = state
      db.revision++
    })

  // The very proof that opened the approval before: any command that passes.
  const proven = ["--prove", "1: true", "--prove", "2: true"]
  expect(unwrap(await doneCmd(w.ctx, proven))).toMatchObject({
    kind: "missing",
    missing: [
      { id: "part:B-2", what: expect.stringContaining('"Speak to it" has not shipped') },
      { id: "part:B-3" },
    ],
    say: expect.stringContaining("qualitylayer board show B-1 --parts"),
    then_do: "qualitylayer tasks --wait",
  })
  await ship("B-2", "shipped")
  await draw(await w.load(slug), "parts", HTML("The new bank"))
  const dropped = ["--leave", "part:B-3", "--why", "You said the old bank stays."]
  const left = JSON.stringify(unwrap(await doneCmd(w.ctx, dropped)))
  expect(left).not.toContain("part:B-3")
  const said = JSON.stringify(unwrap(await doneCmd(w.ctx, proven)))
  const open = unwrap(await taskDetail(w.ctx, id))
  expect([open.verifyMode, open.gate?.locked, said]).toEqual([
    "yours",
    null,
    expect.stringContaining("The part “Write to both” has not shipped"),
  ])

  // A part that is open again holds the approval, in the App as on the record.
  await ship("B-2", "scheduled")
  const locked = "Waits for 1 part to ship"
  const { gate } = unwrap(await taskDetail(w.ctx, id))
  expect(gate?.locked).toBe(locked)
  const sent = await postGate(w.ctx, id, { decision: "approved", gateId: gate?.id })
  expect(!sent.ok && sent.error.message).toContain(locked)
})
