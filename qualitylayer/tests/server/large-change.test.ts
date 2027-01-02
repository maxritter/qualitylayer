// The task of a large change while its parts are built as tasks of their own.

import { afterAll, expect, test } from "bun:test"
import { join } from "node:path"
import { showCard } from "../../src/cli/commands/board-show.ts"
import { doneCmd } from "../../src/cli/commands/done.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { changeBoard } from "../../src/core/board/actions.ts"
import { addIdeas, readIdeas } from "../../src/core/board/ideas-file.ts"
import { nextIdea } from "../../src/core/board/next.ts"
import { readProgress } from "../../src/core/board/progress.ts"
import { matchingCards, unmet } from "../../src/core/board/search.ts"
import { readLedger, snapshot, transact } from "../../src/core/board/store.ts"
import type { BoardCard } from "../../src/core/board/types.ts"
import { leftOpen } from "../../src/core/done/left-open.ts"
import { resolveTaskAttention } from "../../src/core/interaction-shell/attention.ts"
import { liveRow, shellStatus } from "../../src/core/interaction-shell/status.ts"
import { factoryBuilds } from "../../src/core/next/after-approval.ts"
import { recordApproval } from "../../src/core/ship/landing.ts"
import { recordPath } from "../../src/core/ship/pr-record.ts"
import { watchPath } from "../../src/core/ship/pr-watch-record.ts"
import { createTask, patchReadme } from "../../src/core/task/store.ts"
import { taskDetail } from "../../src/server/api-detail.ts"
import { postGate } from "../../src/server/api-gates.ts"
import { listAllTasks, taskSummary } from "../../src/server/api-summary.ts"
import { partRow } from "../../src/ui/board/large-change.ts"
import { entries } from "../../src/ui/board/overview-model.ts"
import { shellGroups } from "../../src/ui/shell/model.ts"
import { stepDocumentOrPending } from "../../src/ui/step-page/document.ts"
import { readableDraft } from "../../src/ui/step-page/state-preparation.ts"
import { partThatAsks, shippedCount } from "../../src/ui/steps/large-change/parts-now.ts"
import { viewOf } from "../../src/ui/task-view-types.ts"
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

test("an approved part is the person's next step until a commit holds it, and only while another waits for it", async () => {
  made ??= await world()
  const repo = await made.repo("shop")
  const { ctx, ref } = repo
  const whole = await repo.task("Move to the new bank")
  await changeBoard(ctx, ref, { op: "link-task", ref: `${ref.id}~${whole.slug}` }, { name: "You" })
  const parts = `- { id: speak, title: Speak to it, partOf: B-1, repository: shop }
- { title: Write to both, partOf: B-1, after: speak }`
  await addIdeas(ctx, ref, readIdeas(parts), { name: "codex" })
  await patchReadme(ctx, whole, { stage: "implement" })
  await repo.git("switch", "-q", "-c", "speak")
  const part = await repo.task("Speak to it")
  await repo.write({ "bank.ts": "export const bank = 1\n" })
  await patchReadme(ctx, part, { stage: "shipped", branch: "speak" })
  await recordApproval(ctx, { ...part, stage: "shipped", branch: "speak" }, "speak")
  const task = `${ref.id}~${part.slug}`
  await transact(ctx, ref, async (db) => {
    for (const card of db.cards) {
      if (card.id === "B-2") Object.assign(card, { state: "shipped", task })
      if (card.id === "B-3") card.state = "scheduled"
    }
    db.revision++
  })
  const look = async () => {
    const board = await readProgress(ctx, ref, snapshot(await readLedger(ctx, ref)))
    const now = { board, cards: board.cards.filter(({ partOf }) => partOf === "B-1") }
    const tasks = await listAllTasks(ctx)
    return {
      rows: now.cards.map((card) => partRow(board, card)),
      leads: partThatAsks(now),
      count: shippedCount(now),
      needsYou: shellGroups(tasks, "", "").you.some(({ id }) => id === task),
      lane: entries([{ project: ref.id, name: "shop", board }], "", "all", false)
        .lanes[2]?.filter(({ card }) => card.partOf)
        .map(({ card }) => `${card.id} ${card.status}`),
      found: matchingCards(board, "", "needs-you").flatMap(({ id, partOf }) => (partOf ? id : [])),
      now,
    }
  }
  const waiting = await look()
  expect(waiting).toMatchObject({
    rows: [{ mark: "you" }, { mark: "waits", words: "After Speak to it is committed" }],
    leads: {
      headline: "Speak to it is approved",
      why: "Create its pull request, then Write to both starts.",
    },
    count: { words: "0 of 2 shipped" },
    needsYou: true,
    lane: ["B-2 Create pull request"],
    found: ["B-2"],
  })
  // With another one committed beside it, its own commit holds not both: nothing promises that the next starts.
  const beside = { ...waiting.now.cards[0], id: "B-9", title: "Beside", change: undefined }
  const both = [...waiting.now.cards, beside].map((card) =>
    card.id === "B-3" ? { ...card, dependsOn: ["B-2", "B-9"] } : card,
  ) as BoardCard[]
  expect(partThatAsks({ board: { ...waiting.now.board, cards: both }, cards: both })?.why).toBe(
    "Create its pull request. Write to both waits for it.",
  )
  // What changed nothing holds nobody up, in another repository either.
  const nothing = waiting.now.cards.map((card) =>
    card.id === "B-3" ? { ...card, repository: "client" } : { ...card, change: "none" as const },
  )
  expect(unmet({ ...waiting.now.board, cards: nothing }, nothing[1] as BoardCard)).toEqual([])
  // Nobody waits for it: it has shipped, and nothing is urgent.
  const alone = { ...waiting.now, cards: waiting.now.cards.filter(({ id }) => id === "B-2") }
  expect([partThatAsks(alone), shippedCount(alone)]).toEqual([
    null,
    { words: "1 of 1 shipped", all: false },
  ])

  // A commit is enough: the next part waits for no merge. People use it only once it is merged.
  await repo.git("add", "bank.ts")
  await repo.git("commit", "-q", "-m", "bank")
  const committed = await look()
  const quiet = { rows: [{ mark: "shipped" }, {}], leads: null, needsYou: false, lane: [] }
  expect(committed).toMatchObject(quiet)
  expect(committed.rows[1]?.words).not.toContain("After")
  expect(committed.count).toEqual({ words: "1 of 2 shipped", all: false })
  const merged = committed.now.cards.map((card) => ({ ...card, state: "shipped", landed: true }))
  expect(shippedCount({ ...committed.now, cards: merged as BoardCard[] }).all).toBe(true)

  // Its pull request conflicts: the person's again everywhere, until an agent is at work on it.
  const url = "https://github.com/acme/shop/pull/7"
  const request = { url, number: 7, state: "open", head: "a".repeat(40), readAt: 1 }
  const conflicts = { ...request, base: "main", branch: "speak", conflicting: true }
  await Bun.write(recordPath(part), JSON.stringify(conflicts))
  expect(await look()).toMatchObject({
    rows: [{ mark: "you", words: "Pull request · conflict" }, {}],
    leads: { why: "Pull request · conflict", move: "Open the pull request" },
    needsYou: true,
    lane: ["B-2 Open the pull request"],
  })
  const resolving = { url, state: "resolving", attempt: 1, at: Date.now() }
  await Bun.write(watchPath(part), JSON.stringify(resolving))
  expect(await look()).toMatchObject(quiet)
}, 30_000)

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
  const page = await draw(await w.load(slug), "plan", HTML("The new bank"))
  const whole = await approve(w, slug)
  const call = { op: "show", params: [], typed: "", flags: {} }
  const show = (part: string) => showCard({ ctx: w.ctx, repo: w.repo, id: part, ...call })

  // Its session builds nothing and waits for all parts in one place; a part is told where the plan and its page are.
  expect(await factoryBuilds(w.ctx, whole)).toBe(false)
  expect(await show("B-1")).toMatchObject({ data: { next: "qualitylayer tasks --wait" } })
  const told = await nextIdea(w.ctx, w.repo, await readLedger(w.ctx, w.repo))
  const context = "context" in told ? told.context : ""
  expect(context).toContain(whole.dir)
  expect(context).toContain(page)

  // An App that was open on the Plan shows the parts, which has no build page, and its approved Plan is no draft.
  const built = unwrap(await taskDetail(w.ctx, id))
  expect(viewOf(built, "implement")).toBe("verify")
  const document = stepDocumentOrPending(built, "plan")
  expect([document?.step, readableDraft(built, document)]).toEqual(["plan", false])

  // The very proof that opened the approval before: any command that passes.
  const proven = ["--prove", "1: true", "--prove", "2: true"]
  expect(unwrap(await doneCmd(w.ctx, proven))).toMatchObject({
    kind: "missing",
    missing: [
      { id: "part:B-2", what: expect.stringContaining('"Speak to it" has not shipped') },
      { id: "part:B-3" },
    ],
    say: expect.stringContaining("qualitylayer board show B-1 --parts"),
    instructions: expect.stringContaining("The Parts in the Large change factory"),
    then_do: "qualitylayer tasks --wait",
  })
  // A part that never got as far as a task has nothing to wait for: the reply says what moves it.
  const card = (part: string, patch: Partial<BoardCard>) =>
    transact(w.ctx, w.repo, async (db) => {
      for (const each of db.cards) if (each.id === part) Object.assign(each, patch)
      db.revision++
    })
  await card("B-2", { state: "failed", error: "Enable this agent in Settings." })
  expect(unwrap(await doneCmd(w.ctx, proven))).toMatchObject({
    missing: [{ what: expect.stringContaining("Enable this agent in Settings.") }, {}],
    then_do: "qualitylayer board retry B-2",
  })
  // Nobody knows whether another machine started it: a retry would be refused, so it is not offered.
  const claim = (attempted: boolean) =>
    transact(w.ctx, w.repo, async (db) => {
      db.claims["B-2"] = { root: w.repo.root, key: "k", agent: "codex", machine: "mini", attempted }
      db.revision++
    })
  const retry = () => changeBoard(w.ctx, w.repo, { op: "retry", id: "B-2" }, { name: "You" })
  await claim(true)
  const unsure = unwrap(await doneCmd(w.ctx, proven))
  expect(unsure).toMatchObject({
    missing: [{ what: expect.stringContaining("Reconnect that machine") }, {}],
    then_do: "qualitylayer board show B-2",
  })
  expect(JSON.stringify(unsure)).not.toContain("board retry")
  expect(await show("B-2")).toMatchObject({
    data: { next: null, held_up: expect.stringContaining("Reconnect that machine") },
  })
  expect(await retry()).toMatchObject({
    error: { message: expect.stringContaining("Reconnect that machine") },
  })
  await claim(false)
  expect(unwrap(await doneCmd(w.ctx, proven))).toMatchObject({
    then_do: "qualitylayer board retry B-2",
  })
  expect((await retry()).ok).toBe(true)
  await card("B-2", { state: "shipped" })
  await card("B-3", { state: "scheduled" })
  await draw(await w.load(slug), "parts", HTML("The new bank"))
  const dropped = ["--leave", "part:B-3", "--why", "You said the old bank stays."]
  const left = JSON.stringify(unwrap(await doneCmd(w.ctx, dropped)))
  expect(left).not.toContain("part:B-3")
  // It left the queue, and its row says why.
  const board = await readLedger(w.ctx, w.repo)
  const gone = board.cards.find(({ id }) => id === "B-3") as BoardCard
  expect(gone.state).toBe("idea")
  expect(partRow(board, gone)).toEqual({
    mark: "dropped",
    words: "Dropped: You said the old bank stays.",
  })
  const said = JSON.stringify(unwrap(await doneCmd(w.ctx, proven)))
  const open = unwrap(await taskDetail(w.ctx, id))
  expect([open.verifyMode, open.gate?.locked, said]).toEqual([
    "yours",
    null,
    expect.stringContaining("The part “Write to both” has not shipped"),
  ])

  // A part that is open again holds the approval, in the App as on the record, before the Board knows of it;
  // so does one the person wants after all, and it is not among what was left out any more.
  const reopened = await createTask(w.ctx, w.repo, "Speak to it")
  await patchReadme(w.ctx, reopened, { stage: "implement" })
  await card("B-2", { state: "shipped", task: `${w.repo.id}~${reopened.slug}` })
  const locked = "Waits for 1 part to ship"
  const { gate } = unwrap(await taskDetail(w.ctx, id))
  expect(gate?.locked).toBe(locked)
  const sent = await postGate(w.ctx, id, { decision: "approved", gateId: gate?.id })
  expect(!sent.ok && sent.error.message).toContain(locked)
  await changeBoard(w.ctx, w.repo, { op: "start", id: "B-3" }, { name: "You" })
  expect(unwrap(await doneCmd(w.ctx, proven))).toMatchObject({
    missing: [{ id: "part:B-2" }, { id: "part:B-3" }],
  })
  expect(await leftOpen(w.ctx, await w.load(slug))).toEqual([])

  // One that was dropped and shipped all the same counts for good: reopened, it holds the approval again.
  await card("B-2", { state: "shipped", task: undefined })
  unwrap(await doneCmd(w.ctx, dropped))
  await card("B-3", { state: "shipped" })
  unwrap(await doneCmd(w.ctx, proven))
  await card("B-3", { state: "needs-you" })
  expect(unwrap(await taskDetail(w.ctx, id)).gate?.locked).toBe(locked)
  expect(unwrap(await doneCmd(w.ctx, proven))).toMatchObject({ missing: [{ id: "part:B-3" }] })
})
