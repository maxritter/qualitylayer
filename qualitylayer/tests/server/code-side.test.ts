// What the Code side reads beside the files themselves: a factory's check and review findings on their
// lines, the reviewed commits of someone else's pull request, and a line comment that reaches an agent
// between its steps wherever it runs.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { commentsCmd } from "../../src/cli/commands/task-comments.ts"
import { readFactoryPin, writeFactoryPin } from "../../src/core/factory-runtime/pin-store.ts"
import { recordBuildStart, recordSliceCommit } from "../../src/core/git/build-start.ts"
import { readPendingWakes } from "../../src/core/run/pending-wake.ts"
import type { Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import type {
  ComponentCheckRecord,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../src/factory-contracts.ts"
import { postBuildComment, taskFileDiff, taskWalkthrough } from "../../src/server/api.ts"
import { type Repo, world } from "../helpers/lastingWorld.ts"

let w: Awaited<ReturnType<typeof world>>
beforeEach(async () => {
  w = await world()
})
afterEach(() => w.cleanup())

async function changed() {
  const repo = await w.repo("code-side")
  await repo.write({ "src/a.ts": "one\n" })
  await repo.commit("base")
  const task = await repo.task("Build it")
  await recordBuildStart(repo.ctx, task)
  await repo.write({ "src/a.ts": "one\ntwo\nthree\n" })
  await recordSliceCommit(repo.ctx, task, await repo.commit("step 1"))
  return { repo, task, id: `${repo.ref.id}~${task.slug}` }
}

async function inRun(ctx: Ctx, task: Task, edit: (run: ResolvedFactoryRun) => ResolvedFactoryRun) {
  const pin = await readFactoryPin(ctx, task.runtimeDir)
  if (!pin) throw new Error("The task has no factory run")
  await writeFactoryPin(ctx, task.runtimeDir, { ...pin, run: edit(pin.run) })
}

const attemptOf = (run: ResolvedFactoryRun, over: Partial<StageAttemptRecord>) =>
  ({ ...(run.attempts[0] as StageAttemptRecord), ...over }) as StageAttemptRecord

const recordOf = (
  outcome: ComponentCheckRecord["outcome"],
  found: [file: string, line: number, message: string][],
): ComponentCheckRecord => ({
  stepId: "types",
  component: null,
  componentDigest: null,
  point: "suite",
  resultFormat: "ql-check-result/v1",
  outcome,
  exitCode: 1,
  summary: "",
  durationMs: 1,
  findings: found.map(([file, startLine, message], index) => ({
    id: `f${index}`,
    file,
    startLine,
    endLine: startLine,
    severity: "high",
    classification: "unambiguous",
    message,
  })),
  findingsDropped: 0,
  notChecked: [],
  candidateDigest: "c",
})

async function walk(ctx: Ctx, id: string) {
  const view = await taskWalkthrough(ctx, id)
  if (!view.ok) throw new Error(view.error.message)
  return view.data
}

test("a factory's check findings stand on their lines: open while they block, then fixed or noted", async () => {
  const { repo, task, id } = await changed()
  const blocked = recordOf("failed", [
    ["src/a.ts", 2, "two is not a word"],
    ["src/other.ts", 1, "not part of this change"],
  ])
  await inRun(repo.ctx, task, (run) => ({
    ...run,
    attempts: [attemptOf(run, { checkRecords: [blocked] })],
  }))
  const [open, ...rest] = (await walk(repo.ctx, id)).findings ?? []
  expect(rest).toEqual([])
  expect(open).toMatchObject({
    file: "src/a.ts",
    line: 2,
    what: "two is not a word",
    state: "open",
  })
  const passed = recordOf("passed", [["src/a.ts", 3, "three could be shorter"]])
  await inRun(repo.ctx, task, (run) => ({
    ...run,
    attempts: [
      attemptOf(run, { checkRecords: [blocked] }),
      attemptOf(run, { attemptId: "second", checkRecords: [passed] }),
    ],
  }))
  const later = (await walk(repo.ctx, id)).findings ?? []
  expect(later.map(({ what, state }) => [what, state])).toEqual([
    ["two is not a word", "fixed"],
    ["three could be shorter", "noted"],
  ])
  // The finding keeps its name while it moves on, so what the person decided on it stays with it.
  expect(later[0]?.id).toBe(open?.id as string)
})

async function pullRequest(repo: Repo) {
  await repo.write({ "src/a.ts": "one\n" })
  await repo.commit("base")
  const main = (await repo.git("rev-parse", "--abbrev-ref", "HEAD")).trim()
  await repo.git("checkout", "-q", "-b", "theirs")
  await repo.write({ "src/a.ts": "one\nlimit = 0\n" })
  const head = await repo.commit("their change")
  await repo.git("checkout", "-q", main)
  return head
}

test("a review of someone else's change shows the reviewed commits, whatever is checked out now", async () => {
  const repo = await w.repo("pull-request")
  const head = await pullRequest(repo)
  const task = await repo.task("Review their pull request")
  const id = `${repo.ref.id}~${task.slug}`
  await inRun(repo.ctx, task, (run) => ({
    ...run,
    pinnedSpec: { ...run.pinnedSpec, kind: "review" },
    attempts: [
      attemptOf(run, {
        surface: "reviews",
        candidate: {
          baseSha: head,
          headSha: head,
          indexDigest: "",
          workingTreeDigest: "",
          untrackedDigest: "",
          toolConfigDigest: "",
          combinedDigest: "",
        } as StageAttemptRecord["candidate"],
      }),
    ],
  }))
  const view = await walk(repo.ctx, id)
  expect(view.changeScope?.range).toBe(head)
  const [file] = view.decided
  expect(file?.path).toBe("src/a.ts")
  const read = (checked: string) =>
    taskFileDiff(repo.ctx, id, "src/a.ts", { revision: file?.stamp, checked })
  const diff = await read(head)
  expect(diff.ok && diff.data.diff).toContain("+limit = 0")
  expect((await read("0".repeat(40))).ok).toBe(false)
})

test("a line comment is stored, announced to the agent, taken once and answered on its line", async () => {
  const { repo, task, id } = await changed()
  const body = { kind: "diff", id: "src/a.ts", line: 2, end: 3, quote: "two\nthree" }
  const posted = await postBuildComment(repo.ctx, id, { ...body, remark: "Name them." })
  if (!posted.ok) throw new Error(posted.error.message)
  // No session of the App works on the task: the agent hears of it wherever it runs.
  expect(posted.data.wake?.status).toBe("queued-for-external")
  const [wake] = await readPendingWakes(repo.ctx, task)
  expect(wake?.prompt).toContain("comments take")
  expect(wake?.prompt).toContain("src/a.ts:2")
  const ctx = { ...repo.ctx, env: { ...repo.ctx.env, QUALITYLAYER_TASK: task.slug } }
  const taken = await commentsCmd(ctx, ["take", "--task", task.slug])
  if (!taken.ok) throw new Error(taken.error.message)
  const { comments } = taken.data as { comments: { id: string; build: object }[] }
  expect(comments.map((comment) => comment.build)).toEqual([body])
  // Taken is told: nothing announces the same comment again.
  expect(await readPendingWakes(repo.ctx, task)).toEqual([])
})

test("at a stop a line comment waits for the decision and wakes nobody", async () => {
  const { repo, task, id } = await changed()
  const posted = await postBuildComment(repo.ctx, id, {
    kind: "diff",
    id: "src/a.ts",
    line: 1,
    remark: "Later.",
    hold: true,
  })
  expect(posted.ok && posted.data.wake).toBeUndefined()
  expect(await readPendingWakes(repo.ctx, task)).toEqual([])
})
