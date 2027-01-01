// A factory changed by command alone, and what stays the person's: a change that takes an approval or a
// review from them, and what another session or they themselves began.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { appendFile, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { buildCmd } from "../../src/cli/commands/build.ts"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { sessionsCmd } from "../../src/cli/commands/sessions.ts"
import { withTask } from "../../src/cli/commands/shared.ts"
import { taskCmd } from "../../src/cli/commands/task.ts"
import { writeConfig } from "../../src/core/config.ts"
import { createRun } from "../../src/core/run/registry.ts"
import { answeredQuestions, askQuestion } from "../../src/core/task/question.ts"
import type { Ctx, Result } from "../../src/ctx.ts"
import { writeLock } from "../../src/server/lock.ts"
import { type Chat, chatRecord } from "../helpers/chatRecord.ts"
import { type Repo, type World, world } from "../helpers/lastingWorld.ts"

const FILE = ".qualitylayer/factories/ours/factory.yaml"
const OURS = `schemaVersion: "0.2.0"
name: Ours
x-qualitylayer:
  profile: 1
blueprint:
  extends: ql/blueprint/delivery
  x-qualitylayer:
    requires: "^1"
`
/** A way from the start that leads past the Plan and its approval. */
const PAST_THE_PLAN = `  start:
    to:
      - { stage: plan, when: Everything else }
      - { stage: implement, when: A small fix in one place }
`
const ONE_MORE_CHECK = `  stages:
    simplify:
      x-qualitylayer: { checks: [contract] }
`
const COMMAND = `  commands: { contract: npm run contract }
`

let w: World
let repo: Repo
let mine: Chat
let other: Chat
beforeAll(async () => {
  w = await world({ offline: true })
  repo = await w.repo("orders")
  await repo.write({ [FILE]: OURS })
  await repo.commit("our factory")
  mine = await chatRecord(w.root, repo.dir)
  other = await chatRecord(w.root, repo.dir, "6b2f1c63-9e2f-4d66-8e68-3a3c7d2e8f21")
})
afterAll(() => w.cleanup())

const factory = (ctx: Ctx, ...args: string[]) => factoryCmd(ctx, args)
const said = (result: Result<unknown>) =>
  result.ok ? JSON.stringify(result.data) : result.error.message
const dataOf = <T>(result: Result<unknown>): T => {
  if (!result.ok) throw new Error(result.error.message)
  return result.data as T
}
const live = () => readFile(join(repo.dir, FILE), "utf8")
/** With one more check after Simplify. */
const CHECKED = OURS.replace("blueprint:\n", `${COMMAND}blueprint:\n`) + ONE_MORE_CHECK

test("a draft goes round by command, and takes the person's words only where an approval goes", async () => {
  expect(said(await factory(mine.ctx, "draft", "begin", "ql/delivery"))).toContain("factory copy")
  const begun = dataOf<{ folder: string }>(await factory(mine.ctx, "draft", "begin", "ours"))
  const again = await factory(other.ctx, "draft", "begin", "ours")
  expect(dataOf(again)).toMatchObject({ folder: begun.folder, files: [], valid: true })
  expect(again.ok && again.terminalText).toContain("begun by Claude Code")

  const draft = join(begun.folder, "factory.yaml")
  await writeFile(draft, CHECKED)
  expect(dataOf(await factory(mine.ctx, "validate", "ours", "--draft"))).toMatchObject({
    valid: true,
  })
  expect(dataOf(await factory(mine.ctx, "plan", "ours"))).toMatchObject({
    ...{ changed: ["factory.yaml"], needs_words: false, valid: true },
    looser: [{ what: "command", because: "Run `npm run contract` on this computer" }],
  })
  expect(await live()).toBe(OURS)
  dataOf(await factory(mine.ctx, "draft", "save", "ours"))
  expect(await live()).toContain("npm run contract")

  dataOf(await factory(mine.ctx, "draft", "begin", "ours"))
  await appendFile(draft, PAST_THE_PLAN)
  expect(dataOf(await factory(mine.ctx, "plan", "ours"))).toMatchObject({
    looser: [{ what: "approval", where: "Plan", needs_words: true }],
    needs_words: true,
  })
  const refused = said(await factory(mine.ctx, "draft", "save", "ours"))
  expect(refused).toContain("Only the person gives up the approval in Plan")
  expect(await live()).not.toContain("A small fix")
  await mine.types("Small fixes may skip the plan in our factory.")
  const words = ["--asked", "Small fixes may skip the plan in our factory."]
  dataOf(await factory(mine.ctx, "draft", "save", "ours", ...words))
  expect(await live()).toContain("A small fix")

  // The factory broke meanwhile: plan, validate and save read what a save would leave, and say the same.
  const { folder } = dataOf<{ folder: string }>(await factory(mine.ctx, "draft", "begin", "ours"))
  await Bun.write(join(folder, "stages/simplify.md"), "Keep it short.\n")
  await appendFile(join(repo.dir, FILE), "  worker: [\n")
  const plan = await factory(mine.ctx, "plan", "ours")
  const [problem] = dataOf<{ problems: { message: string }[] }>(plan).problems
  expect(plan.ok && plan.terminalText).toContain(problem?.message ?? "nothing")
  for (const args of [
    ["validate", "ours", "--draft"],
    ["draft", "save", "ours"],
  ]) {
    const refusal = await factory(mine.ctx, ...args)
    expect(JSON.stringify(refusal)).toContain(JSON.stringify(problem?.message).slice(1, -1))
  }
  dataOf(await factory(mine.ctx, "draft", "discard", "ours"))
})

test("an edit of the live factory that leads past an approval stops the next start of an agent", async () => {
  await repo.write({ [FILE]: OURS })
  await writeConfig(repo.ctx, { defaultFactory: { projects: { [repo.ref.id]: "ours" } } })
  const start = (title: string, ...more: string[]) =>
    taskCmd(other.ctx, ["start", "--title", title, `Add ${title}`, ...more])
  dataOf(await start("a date filter"))

  await repo.write({ [FILE]: CHECKED + PAST_THE_PLAN })
  expect(said(await start("a week filter"))).toContain("gives up the approval in Plan")
  await repo.write({ [FILE]: CHECKED })
  dataOf(await start("a month filter"))

  // One task without the Plan's approval, by their words, is no measure for the next.
  await other.types("Add a year filter without asking me about the plan.")
  const once = ["--asked", "Add a year filter without asking me about the plan."]
  dataOf(await start("a year filter", "--param", "approvalCadence=verify-only", ...once))
  await repo.write({ [FILE]: CHECKED + PAST_THE_PLAN })
  expect(said(await start("a total"))).toContain("gives up the approval in Plan")

  // Once they agreed, the changed factory is the one they have.
  await other.types("Yes, small fixes may go without a plan.")
  dataOf(await start("a total", "--asked", "Yes, small fixes may go without a plan."))
  dataOf(await start("an average"))
})

test("an agent ends its own draft, session and schedule, and nobody else's", async () => {
  dataOf(await factory(mine.ctx, "draft", "begin", "ours"))
  expect(said(await factory(other.ctx, "draft", "discard", "ours"))).toContain("Only the person")
  dataOf(await factory(mine.ctx, "draft", "discard", "ours"))
  expect(said(await factory(mine.ctx, "draft", "show", "ours"))).toContain("There is no draft")

  const now = Date.now()
  const row = {
    ...{ taskId: `${repo.ref.id}~nightly`, taskSlug: "nightly", taskTitle: "Nightly export" },
    ...{ repoId: repo.ref.id, state: "scheduled", startAt: now + 3_600_000, createdAt: now },
    ...{ agent: "codex", model: "", effort: "high", works: "checkout", changedBy: "command" },
  }
  const run = createRun(w.home, {
    ...{ agent: "codex", cwd: repo.dir, purpose: { kind: "task", task: row.taskId } },
    idempotencyKey: "own",
  } as Parameters<typeof createRun>[1])
  const asked: string[] = []
  for (const { ctx } of [mine, other]) {
    await writeLock(ctx, {
      pid: process.pid,
      port: 1,
      token: "t",
      started: 1,
      version: "0",
      build: "b",
      exe: "x",
    } as Parameters<typeof writeLock>[1])
    ctx.http.fetch = (async (url: string) => {
      asked.push(new URL(url).pathname)
      return Response.json({ ok: true, schedules: [row], cancelled: true })
    }) as typeof ctx.http.fetch
  }
  await mine.runs(
    "qualitylayer build schedule nightly --at 2027-02-01T03:00",
    "task: nightly\nmessage: The build starts then by itself, while QualityLayer runs on this computer.",
  )
  await mine.runs("qualitylayer build start --agent codex --task nightly", `run: ${run.id}`)
  await other.says(`I ran qualitylayer build start --agent codex: run: ${run.id}`)
  for (const ends of [
    (ctx: Ctx) => buildCmd(ctx, ["unschedule", "nightly"]),
    (ctx: Ctx) => sessionsCmd(ctx, ["stop", run.id]),
  ]) {
    expect(said(await ends(other.ctx))).toContain("Only the person")
    expect((await ends(mine.ctx)).ok).toBe(true)
  }
  expect(asked.filter((path) => path.includes("/command/"))).toEqual([
    "/api/schedules/command/cancel",
    "/api/agent-sessions/command/stop",
  ])
})

test("an answer typed in another chat counts once the words name the task", async () => {
  const task = await repo.task("Retry failed webhooks")
  await repo.task("Export invoices")
  const input = { question: "How often?", choices: ["Three times", "Until it works"] }
  const question = dataOf<{ question: { id: string } }>(await askQuestion(other.ctx, task, input))
  const answer = (words: string, ...more: string[]) =>
    questionCmd(withTask(mine.ctx, task.slug), [
      ...["answered", words, "--id", question.question.id, ...more],
    ])
  await mine.types("Take the second one.")
  expect(said(await answer("Take the second one."))).toContain("do not say that they mean this one")
  await mine.types("For Retry failed webhooks take the second one.")
  dataOf(await answer("For Retry failed webhooks take the second one.", "--choice", "2"))
  expect((await answeredQuestions(mine.ctx, task)).at(-1)).toMatchObject({
    choice: "Until it works",
  })
})
