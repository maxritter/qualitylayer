// Every question on a line of the change gets an answer. The session waiting at Review answers
// first; a question it did not take within 15 s, or took and then went quiet on for a minute, goes to
// one fresh helper (a session visibly at work keeps it); with no session waiting the helper starts at
// once. A question neither answered says
// why, and Ask again sends it round once more. The worker's helper is a stand-in here: no agent runs.

import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  askAgain,
  type Comment,
  claimForHelper,
  putDrafts,
  readComments,
  resolveComments,
  settleHelperQuestions,
  takeReviewQuestions,
} from "../../src/core/gate/comments.ts"
import {
  answersIn,
  dueForHelper,
  runAnswers,
  SESSION_MAX_MS,
  SESSION_PICK_MS,
  SESSION_QUIET_MS,
} from "../../src/core/review/answers.ts"
import type { Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { memCtx } from "../helpers/memCtx.ts"

const anchor = (line: number) => ({ file: "src/main.ts", side: "new" as const, line })
const task = {
  runtimeDir: "/runtime/task",
  repoRoot: "/repo",
  dir: "/repo/docs/plans/t",
  slug: "t",
}

const question = (over: Partial<Comment> = {}): Comment => ({
  id: "q",
  doc: "final",
  quote: "src/main.ts:1  x",
  remark: "Why?",
  created: 0,
  anchor: anchor(1),
  ask: "question",
  ...over,
})

async function asked(ctx: ReturnType<typeof memCtx>["ctx"], remarks: string[]) {
  return putDrafts(
    ctx,
    task,
    "final",
    remarks.map((remark, i) => ({
      quote: `src/main.ts:${i + 1}  x`,
      remark,
      anchor: anchor(i + 1),
      ask: "question" as const,
    })),
  )
}

/** A session of the task in `wait`: it says it waits and its heartbeat is fresh. */
async function waitingSession(ctx: ReturnType<typeof memCtx>["ctx"]) {
  const now = ctx.clock.now()
  await ctx.fs.writeFile(
    `${task.runtimeDir}/session.json`,
    JSON.stringify({
      agent: "claude-code",
      phase: "verify",
      state: "waiting",
      heartbeat: now,
      since: now,
      checkout: "/repo",
    }),
  )
}

describe("when a question goes to the helper", () => {
  test("at once when no session waits; after 15 s when one waits but did not take it", () => {
    const q = question({ created: 1_000 })
    expect(dueForHelper(q, 1_000, false)).toBe(true)
    expect(dueForHelper(q, 1_000 + SESSION_PICK_MS - 1, true)).toBe(false)
    expect(dueForHelper(q, 1_000 + SESSION_PICK_MS, true)).toBe(true)
  })

  test("a session that took it keeps it while it visibly works; quiet for a minute, or ten minutes in all, and it goes", () => {
    const taken = question({ answeredBy: "session", delivered: true, pickedAt: 5_000 })
    expect(dueForHelper(taken, 5_000 + SESSION_QUIET_MS - 1, true, null)).toBe(false)
    expect(dueForHelper(taken, 5_000 + SESSION_QUIET_MS, true, null)).toBe(true)
    // A tool call 30 s ago: still working, however long it has held the question.
    const busy = 5_000 + 5 * 60_000
    expect(dueForHelper(taken, busy, true, busy - 30_000)).toBe(false)
    expect(dueForHelper(taken, busy, true, busy - SESSION_QUIET_MS)).toBe(true)
    expect(dueForHelper(taken, 5_000 + SESSION_MAX_MS, true, 5_000 + SESSION_MAX_MS - 1)).toBe(true)
    expect(dueForHelper(question({ answer: "Because." }), 10 ** 9, false)).toBe(false)
    expect(dueForHelper(question({ noAnswer: "ran out of time" }), 10 ** 9, false)).toBe(false)
    expect(dueForHelper(question({ answeredBy: "helper" }), 10 ** 9, false)).toBe(false)
    expect(dueForHelper(question({ ask: "change" }), 10 ** 9, false)).toBe(false)
  })
})

describe("who holds a question", () => {
  test("the session's wait never takes a question the helper took, and marks what it takes as its own", async () => {
    const { ctx } = memCtx()
    await asked(ctx, ["One?", "Two?"])
    const [first] = await readComments(ctx, task)
    await claimForHelper(ctx, task, (c) => c.id === first?.id)
    const taken = await takeReviewQuestions(ctx, task)
    expect(taken.map((c) => [c.remark, c.answeredBy])).toEqual([["Two?", "session"]])
  })

  test("the helper's answers land, a question it left gets the reason, and a session's answer is kept", async () => {
    const { ctx } = memCtx()
    const [a, b, c] = await asked(ctx, ["A?", "B?", "C?"])
    if (a === undefined || b === undefined || c === undefined) throw new Error("not saved")
    await resolveComments(ctx, task, [c.id], "The session's answer.")
    await settleHelperQuestions(
      ctx,
      task,
      new Map([
        [a.id, "The helper's answer."],
        [c.id, "Too late."],
      ]),
      [a.id, b.id, c.id],
      "Sonnet ran out of time after 4 min",
    )
    const after = await readComments(ctx, task)
    expect(after.map((x) => [x.answer, x.noAnswer])).toEqual([
      ["The helper's answer.", undefined],
      [undefined, "Sonnet ran out of time after 4 min"],
      ["The session's answer.", undefined],
    ])
  })

  test("Ask again puts an unanswered question back as new; an answered one stays", async () => {
    const { ctx } = memCtx()
    const [a] = await asked(ctx, ["A?"])
    if (a === undefined) throw new Error("not saved")
    await claimForHelper(ctx, task, () => true)
    await settleHelperQuestions(ctx, task, new Map(), [a.id], "no answer")
    expect(await askAgain(ctx, task, a.id)).toBe(true)
    const [back] = await readComments(ctx, task)
    expect([back?.delivered, back?.answeredBy, back?.noAnswer]).toEqual([
      undefined,
      undefined,
      undefined,
    ])
    await resolveComments(ctx, task, [a.id], "Answered.")
    expect(await askAgain(ctx, task, a.id)).toBe(false)
  })
})

describe("the helper's reply", () => {
  test("one section per question, by its id; unknown ids and empty sections are dropped", () => {
    const reply = "## q1\nBecause of the limit.\n\n## other\nNo.\n\n## q2\n\n## q3\nSee line 4.\n"
    expect([...answersIn(reply, ["q1", "q2", "q3"])]).toEqual([
      ["q1", "Because of the limit."],
      ["q3", "See line 4."],
    ])
  })
})

describe("the worker", () => {
  const helperAnswering =
    (said: Comment[][]) =>
    async (
      ctx: Parameters<typeof settleHelperQuestions>[0],
      t: Task,
      _run: unknown,
      questions: Comment[],
    ) => {
      said.push(questions)
      await settleHelperQuestions(
        ctx,
        t,
        new Map(questions.map((q) => [q.id, `Helper on ${q.remark}`])),
        questions.map((q) => q.id),
        "no answer",
      )
    }

  test("with no session waiting, one helper answers every open question at once, then the worker ends", async () => {
    const { ctx } = memCtx()
    await asked(ctx, ["A?", "B?"])
    const runs: Comment[][] = []
    const result = await runAnswers(ctx, task as Task, helperAnswering(runs))
    expect(runs.map((r) => r.map((q) => q.remark))).toEqual([["A?", "B?"]])
    expect(result.answered).toBe(2)
    expect((await readComments(ctx, task)).map((c) => c.answer)).toEqual([
      "Helper on A?",
      "Helper on B?",
    ])
    expect(await ctx.fs.exists(`${task.runtimeDir}/answers.json`)).toBe(false)
  })

  test("a waiting session that answers in time costs no helper", async () => {
    const { ctx } = memCtx()
    await waitingSession(ctx)
    await asked(ctx, ["A?"])
    const [taken] = await takeReviewQuestions(ctx, task)
    if (taken === undefined) throw new Error("the session took nothing")
    await resolveComments(ctx, task, [taken.id], "The session answered.")
    const runs: Comment[][] = []
    await runAnswers(ctx, task as Task, helperAnswering(runs))
    expect(runs).toEqual([])
  })

  test("a session that took a question and went quiet hands it to the helper after a minute", async () => {
    const { ctx } = memCtx()
    await waitingSession(ctx)
    await asked(ctx, ["A?"])
    const started = ctx.clock.now()
    await takeReviewQuestions(ctx, task)
    const runs: Comment[][] = []
    await runAnswers(ctx, task as Task, helperAnswering(runs))
    expect(runs).toHaveLength(1)
    expect(ctx.clock.now() - started).toBeGreaterThanOrEqual(SESSION_QUIET_MS)
    const [after] = await readComments(ctx, task)
    expect([after?.answeredBy, after?.answer]).toEqual(["helper", "Helper on A?"])
  })

  test("the real helper reads the brief, answers by id and its run is costed; a question it skipped says why", async () => {
    const root = mkdtempSync(join(tmpdir(), "ql-answers-"))
    try {
      const home = join(root, "home")
      mkdirSync(join(home, ".claude"), { recursive: true })
      const repo = join(root, "repo")
      mkdirSync(repo, { recursive: true })
      const claude = fakeExecutable(
        root,
        "claude",
        `const brief = await new Response(Bun.stdin.stream()).text();
        const ids = [...brief.matchAll(/^### (\\S+)$/gm)].map((m) => m[1]);
        const said = "## " + ids[0] + "\\nThe gateway's limit wins (meter.ts line 12).";
        console.log(JSON.stringify({ type: "result", result: said }));`,
      )
      const real = realCtx({
        env: {
          HOME: home,
          QUALITYLAYER_HOME: join(home, ".qualitylayer"),
          QUALITYLAYER_CLAUDE_BIN: claude,
          PATH: process.env.PATH ?? "",
        },
        cwd: repo,
      })
      const t = {
        ...task,
        runtimeDir: join(root, "runtime"),
        repoRoot: repo,
        dir: join(repo, "plan"),
      }
      await putDrafts(real, t, "final", [
        {
          quote: "src/meter.ts:3  x",
          remark: "Which limit wins?",
          anchor: anchor(3),
          ask: "question",
        },
        { quote: "src/meter.ts:5  y", remark: "Billable?", anchor: anchor(5), ask: "question" },
      ])
      await runAnswers(real, t as Task)
      const after = await readComments(real, t)
      expect(after.map((c) => [c.answer, c.noAnswer])).toEqual([
        ["The gateway's limit wins (meter.ts line 12).", undefined],
        [undefined, expect.stringContaining("gave no answer")],
      ])
      expect(readFileSync(join(t.runtimeDir, "review-costs.ndjson"), "utf8")).toContain(
        '"point":"question"',
      )
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("the worker ends at once when its task goes, also with a question open", async () => {
    const root = mkdtempSync(join(tmpdir(), "ql-answers-gone-"))
    try {
      const real = realCtx({ env: { HOME: root, QUALITYLAYER_HOME: root }, cwd: root })
      const t = { ...task, runtimeDir: join(root, "runtime"), repoRoot: root, dir: root } as Task
      // A document's comment waits for a session for a while before a helper takes it.
      await putDrafts(real, t, "plan", [{ quote: "One line", remark: "Why?" }])
      const runs: Comment[][] = []
      const ended = runAnswers(real, t, helperAnswering(runs)).then(() => "ended")
      const after = (ms: number) => Bun.sleep(ms).then(() => "still waiting")
      expect(await Promise.race([ended, after(300)])).toBe("still waiting")
      rmSync(t.runtimeDir, { recursive: true, force: true })
      expect(await Promise.race([ended, after(30_000)])).toBe("ended")
      expect(runs).toEqual([])
      expect(await real.fs.exists(t.runtimeDir)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test("a question a dead worker's helper held is answered first by the next worker", async () => {
    const { ctx } = memCtx()
    await asked(ctx, ["A?"])
    await claimForHelper(ctx, task, () => true)
    const runs: Comment[][] = []
    await runAnswers(ctx, task as Task, helperAnswering(runs))
    expect(runs.map((r) => r.map((q) => q.remark))).toEqual([["A?"]])
  })
})
