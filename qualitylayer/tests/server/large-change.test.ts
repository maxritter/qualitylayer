// The task of a large change while its parts are built as tasks of their own.

import { afterAll, expect, test } from "bun:test"
import { join } from "node:path"
import { showCard } from "../../src/cli/commands/board-show.ts"
import { doneCmd } from "../../src/cli/commands/done.ts"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { withTask } from "../../src/cli/commands/shared.ts"
import { shipCmd } from "../../src/cli/commands/ship.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { changeBoard } from "../../src/core/board/actions.ts"
import { addIdeas, readIdeas } from "../../src/core/board/ideas-file.ts"
import { nextIdea } from "../../src/core/board/next.ts"
import { readProgress } from "../../src/core/board/progress.ts"
import { matchingCards, unmet } from "../../src/core/board/search.ts"
import { readLedger, snapshot, transact } from "../../src/core/board/store.ts"
import type { BoardCard } from "../../src/core/board/types.ts"
import { doneMeansOf } from "../../src/core/docs/done-means.ts"
import { leftOpen } from "../../src/core/done/left-open.ts"
import { openReview } from "../../src/core/done/open-review.ts"
import { provePoints } from "../../src/core/done/prove-points.ts"
import { open, readGate, record } from "../../src/core/gate/gate.ts"
import { writeGate } from "../../src/core/gate/gate-types.ts"
import { resolveTaskAttention } from "../../src/core/interaction-shell/attention.ts"
import { liveRow, shellStatus } from "../../src/core/interaction-shell/status.ts"
import { factoryBuilds } from "../../src/core/next/after-approval.ts"
import { noteBuildLead } from "../../src/core/next/build-lead.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { recordApproval } from "../../src/core/ship/landing.ts"
import { recordPath } from "../../src/core/ship/pr-record.ts"
import { watchPath } from "../../src/core/ship/pr-watch-record.ts"
import { bindSession, boundSlug, sessionKey } from "../../src/core/task/binding.ts"
import { advance } from "../../src/core/task/machine.ts"
import {
  createTask,
  loadTask,
  patchReadme,
  readSession,
  registerProject,
  type Task,
  touchSession,
} from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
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
import { chatRecord } from "../helpers/chatRecord.ts"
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

/** The same context for an agent session of this name. */
const withSession = (ctx: Ctx, name: string): Ctx => ({
  ...ctx,
  env: { ...ctx.env, get: (key) => (key === "QUALITYLAYER_SESSION" ? name : ctx.env.get(key)) },
})

test("the person approves a part in the chat of the session that looks after the whole", async () => {
  const w = await stopWorld()
  const origin = join(w.root, "origin.git")
  await w.git("init", "-q", "--bare", origin)
  await w.git("remote", "add", "origin", origin)
  const whole = await createTask(w.ctx, w.repo, "Move to the new bank")
  await patchReadme(w.ctx, whole, { stage: "implement" })
  const ref = `${w.repo.id}~${whole.slug}`
  await changeBoard(w.ctx, w.repo, { op: "link-task", ref }, { name: "You" })
  await addIdeas(w.ctx, w.repo, readIdeas(PARTS), { name: "codex" })

  // The part is built in a copy of its own, which the checkout of the lead does not hold.
  const cwd = join(w.root, "speak")
  await w.git("worktree", "add", "-q", "-b", "speak", cwd)
  const QUALITYLAYER_HOME = w.ctx.home
  const copy = (await chatRecord(w.root, cwd, "part-agent", { QUALITYLAYER_HOME })).ctx
  const repo = unwrap(await resolveRepo(copy))
  await registerProject(copy, repo)
  const made = await createTask(copy, repo, "Speak to it")
  const plan = join(made.dir, "01-plan.md")
  await Bun.write(plan, replaceBody(await Bun.file(plan).text(), TASK_PLAN))
  const load = async () => (await loadTask(copy, repo, made.slug)) as Task
  unwrap(await open(copy, await load(), "01-plan.md"))
  unwrap(await record(copy, await load(), "approved", { by: "cockpit", force: true }))
  await transact(w.ctx, w.repo, async (db) => {
    const card = db.cards.find(({ id }) => id === "B-2")
    Object.assign(card ?? {}, { task: `${repo.id}~${made.slug}`, state: "active" })
    db.revision++
  })

  const chat = await chatRecord(w.root, w.cwd, "lead", { QUALITYLAYER_HOME })
  await bindSession(chat.ctx, whole)
  const from = (ctx: Ctx) => ({ ...withTask(ctx, made.slug), invocationTask: made.slug })
  const at = { ...from(chat.ctx), visitsTask: true }
  const approves = (asked: string, ctx: Ctx = at) =>
    gateCmd(ctx, ["decide", "approve", "--asked", asked])
  const refused = async (why: string, ...given: Parameters<typeof approves>) => {
    const answer = await approves(...given)
    expect(!answer.ok && answer.error.message).toContain(why)
    expect((await readGate(copy, await load()))?.decision).toBe("pending")
  }

  await chat.types("Passt so, nimm das.")
  const verify = unwrap(await advance(copy, await load(), "tasks_complete"))
  await Bun.write(join(cwd, "app.ts"), "export const one = 2\n")
  for (const { n } of await doneMeansOf(copy, verify))
    unwrap(await provePoints(copy, verify, { points: [n], command: "true" }))
  unwrap(await openReview(copy, await load()))
  await touchSession(copy, await load(), "codex")

  // Said before the review opened, in a dialog about another part, and about another part.
  await refused("since this began to wait", "Passt so, nimm das.")
  const another = "do not say that they mean this one"
  await chat.answers("May Write to both ship?", "Ja, mach das.")
  await refused(another, "Ja, mach das.")
  // Their whole message says which one they mean, also a task only the lead's checkout has.
  await chat.types("Only for Write to both. Approve it and open the PR.")
  await refused(another, "Approve it and open the PR.")
  await createTask(w.ctx, w.repo, "Rewrite billing")
  await chat.types("Approve Rewrite billing and open its PR.")
  await refused(another, "Approve Rewrite billing and open its PR.")
  await chat.types("Looks right to me, go ahead.")
  const patch = (id: string, change: Partial<BoardCard>) =>
    transact(w.ctx, w.repo, async (db) => {
      for (const card of db.cards) if (card.id === id) Object.assign(card, change)
      db.revision++
    })
  // Another session has the same words, and a part of another large change is none of this one's.
  const other = await chatRecord(w.root, w.cwd, "other", { QUALITYLAYER_HOME })
  await other.types("Looks right to me, go ahead.")
  await refused("lives in", "Looks right to me, go ahead.", from(other.ctx))
  await patch("B-2", { partOf: "B-3" })
  await refused("lives in", "Looks right to me, go ahead.")
  await patch("B-2", { partOf: "B-1" })

  // The review they saw is replaced while their words are on the way: an answer about the part, or one that
  // names it, whatever was asked.
  const replacing: Ctx["fs"]["withLock"] = async (path, run) => {
    const shown = path.endsWith("gate.lock") ? await readGate(copy, await load()) : null
    if (shown?.id) {
      const next = { id: `${shown.id}-next`, opened: Date.now(), earlier: [shown.id] }
      await writeGate(copy, await load(), { ...shown, ...next })
    }
    return at.fs.withLock(path, run)
  }
  const late = { ...at, fs: { ...at.fs, withLock: replacing } }
  const moved = "changed after the person said this"
  await chat.answers("Is anything left on Speak to it?", "Nimm es so.")
  await refused(moved, "Nimm es so.", late)
  await chat.answers("Which part is ready?", "I approve Speak to it.")
  await refused(moved, "I approve Speak to it.", late)

  // A part quoted above their words names nothing, and a dropped one is still another.
  await chat.types("> Speak to it\nOnly for Write to both. Approve it now.")
  await refused(another, "Approve it now.")
  await patch("B-3", { dropped: "Later." })
  await refused(another, "Approve it now.")
  await patch("B-3", { dropped: undefined })

  // Two parts wait, and one message approves both; a question after it takes nothing back.
  const second = await createTask(w.ctx, w.repo, "Write to both")
  const its = join(second.dir, "01-plan.md")
  await Bun.write(its, replaceBody(await Bun.file(its).text(), TASK_PLAN))
  unwrap(await open(w.ctx, second, "01-plan.md"))
  await patch("B-3", { task: `${w.repo.id}~${second.slug}`, state: "active" })
  await chat.answers("Which of the two do you approve?", "Approve both.")
  await chat.types("How long will the rest take?")
  expect(unwrap(await approves("Approve both."))).toMatchObject({
    decided: "approved",
    message: expect.stringContaining(`ship create --task ${made.slug}`),
  })
  const beside = { ...withTask(chat.ctx, second.slug), invocationTask: second.slug }
  expect(unwrap(await approves("Approve both.", { ...beside, visitsTask: true }))).toMatchObject({
    decided: "approved",
  })
  expect((await readGate(w.ctx, second))?.decision).toBe("approved")
  // Its page shows it, its own agent is still the one that works on it, and the lead stays with the whole.
  const shown = unwrap(await taskDetail(copy, `${repo.id}~${made.slug}`))
  expect(shown).toMatchObject({
    stage: "shipped",
    gate: { decision: "approved", asked: "Approve both." },
  })
  expect((await readSession(copy, await load()))?.agent).toBe("codex")
  expect(boundSlug(chat.ctx, w.repo.id, sessionKey(chat.ctx.env) ?? "")).toBe(whole.slug)

  const create = (asked: string) => shipCmd(at, ["create", "--asked", asked])
  expect((await create("Passt so, nimm das.")).ok).toBe(false)
  await chat.types("Und mach den PR auf.")
  expect(unwrap(await create("Und mach den PR auf."))).toMatchObject({ done: ["commit", "push"] })
  expect(await w.git("show", "origin/speak:app.ts")).toContain("one = 2")
}, 60_000)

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

  // Dropped while the person builds it in a window of their own: that session is theirs to end, its card
  // calls nobody, and wanted again it goes on there.
  const theirs = await createTask(w.ctx, w.repo, "Write to both")
  await patchReadme(w.ctx, theirs, { stage: "implement" })
  await noteBuildLead(withSession(w.ctx, "their-window"), theirs)
  const ref = `${w.repo.id}~${theirs.slug}`
  await card("B-3", { state: "active", task: ref })
  const { say } = unwrap(await doneCmd(w.ctx, dropped)) as { say: string }
  expect(say).toContain("B-3 is dropped. Still running: the session the person started")
  expect(say).toContain(w.cwd)
  expect(await show("B-3")).toMatchObject({
    data: { dropped: "You said the old bank stays.", next: "qualitylayer board start B-3" },
  })
  await changeBoard(w.ctx, w.repo, { op: "start", id: "B-3" }, { name: "You" })
  const again = (await readLedger(w.ctx, w.repo)).cards.find(({ id }) => id === "B-3")
  expect(again).toMatchObject({ state: "active", task: ref })
  expect(again).not.toHaveProperty("dropped")
  await card("B-3", { state: "scheduled", task: undefined })

  // One that was dropped and shipped all the same counts for good: reopened, it holds the approval again.
  await card("B-2", { state: "shipped", task: undefined })
  unwrap(await doneCmd(w.ctx, dropped))
  await card("B-3", { state: "shipped" })
  unwrap(await doneCmd(w.ctx, proven))
  await card("B-3", { state: "needs-you" })
  expect(unwrap(await taskDetail(w.ctx, id)).gate?.locked).toBe(locked)
  expect(unwrap(await doneCmd(w.ctx, proven))).toMatchObject({ missing: [{ id: "part:B-3" }] })
})
