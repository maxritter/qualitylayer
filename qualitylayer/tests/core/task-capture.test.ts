import { expect, spyOn, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createMemoryService } from "../../src/core/memory/index.ts"
import { type Need, needQuestionText } from "../../src/core/need/need.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { reviewFile } from "../../src/core/review/cross.ts"
import { advance } from "../../src/core/task/machine.ts"
import {
  type AnsweredQuestion,
  answeredQuestions,
  writeAnswered,
} from "../../src/core/task/question.ts"
import { appendEvent, createTask, type Task } from "../../src/core/task/store.ts"
import { ok, realCtx } from "../../src/ctx.ts"
import { captureTaskLessons } from "../../src/task-capture.ts"
import { withTaskMemory } from "../../src/task-memory.ts"

const LONG_QUESTION = `Which row cap applies to exports when a filter is empty? ${"Context words. ".repeat(30)}`
const answers = (): AnsweredQuestion[] => [
  { id: "q1", question: LONG_QUESTION, number: 1, choice: "10,000 rows", at: 1 },
  { id: "q2", question: "Where does the cap live?", number: 2, choice: "src/export.ts", at: 2 },
  // The Plan's approval is recorded on the gate; it is no decision about the project.
  {
    id: "q3",
    question: "Approve this Plan?",
    number: 3,
    choice: "Approve",
    at: 3,
    gate: "01-plan.md",
  },
]
const REVIEW = [
  "REVISE: 2 items",
  "",
  "1. The export ignores the row cap when a filter is empty. Rows above 10,000 are returned.",
  "   Answer: Taken · the cap now applies before the filter",
  "2. The header casing differs from the docs.",
  "   Answer: Kept · the docs follow the code",
  "",
].join("\n")
const NOTE = "Exports gain a row cap, so the CSV writer changes too."

/**
 * `passed`: the judgement passed, so Verify is the person's (mode `yours`). `shipped_red`: the
 * judgement never passed, and the person shipped it as it stood.
 */
async function fixture(reach: "passed" | "shipped_red" = "passed") {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "ql-task-capture-")))
  const ctx = realCtx({
    cwd: root,
    env: { HOME: root, QUALITYLAYER_HOME: join(root, "ql"), PATH: process.env.PATH },
  })
  await ctx.git.run(root, ["init", "-q"])
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const project = repo.data.id
  const service = createMemoryService(ctx)
  await service.registerProject({ id: project, name: "Capture", root })
  const prepare = async (title: string): Promise<Task> => {
    let task = await createTask(ctx, repo.data, title)
    await writeAnswered(ctx, task, answers())
    await mkdir(join(task.dir, "reviews"), { recursive: true })
    await ctx.fs.writeFile(reviewFile(task, "verify"), REVIEW)
    await appendEvent(ctx, task, {
      event: "plan_amended",
      by: "agent",
      changed: ["01-plan.md"],
      note: NOTE,
    })
    for (const event of ["gate_approved", "tasks_complete"] as const) {
      const moved = await advance(ctx, task, event)
      if (!moved.ok) throw new Error(moved.error.message)
      task = moved.data
    }
    await appendEvent(ctx, task, {
      event: "verify_result",
      passed: reach === "passed",
      iteration: 1,
    })
    if (reach === "shipped_red") {
      const moved = await advance(ctx, task, "gate_approved")
      if (!moved.ok) throw new Error(moved.error.message)
      task = moved.data
    }
    return task
  }
  const lessons = async () => (await service.list({ project, source: "task", limit: 100 })).items
  return {
    ctx,
    root,
    project,
    service,
    prepare,
    lessons,
    close: async () => {
      await service.close()
      await rm(root, { recursive: true, force: true })
    },
  }
}

test("a task in the person's review saves its answers, Taken finding and amendment once each", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Export rows")
    expect(task.stage).toBe("verify")
    expect(await captureTaskLessons(f.ctx, task, f.service)).toEqual({
      saved: 4,
      unchanged: 0,
      failed: 0,
    })
    const saved = await f.lessons()
    expect(saved.map((lesson) => lesson.kind).sort()).toEqual([
      "bugfix",
      "decision",
      "decision",
      "discovery",
    ])
    expect(saved.every((lesson) => lesson.title.length <= 120)).toBe(true)
    expect(saved.find((lesson) => lesson.kind === "bugfix")?.title).toStartWith(
      "The export ignores the row cap",
    )
    // The second Review reply saves nothing new.
    expect(await captureTaskLessons(f.ctx, task, f.service)).toEqual({
      saved: 0,
      unchanged: 4,
      failed: 0,
    })
    expect(await f.lessons()).toHaveLength(4)
  } finally {
    await f.close()
  }
})

test("capture excludes only record-linked Need availability answers and preserves build decisions and history", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Export prerequisite"),
      opened = f.ctx.clock.now()
    const need: Need = {
      for: "T3",
      what: "A fixture check service",
      why: "Run the fixture check",
      kind: "service",
      check: null,
      steps: [],
      place: null,
      ignored: false,
      state: "open",
      opened,
      waiting: null,
      set: null,
      reopened: null,
      resolved: null,
      told: false,
    }
    const record = () =>
      f.ctx.fs.writeFile(join(task.runtimeDir, "needs.json"), JSON.stringify({ needs: [need] }))
    await record()
    const availability: AnsweredQuestion = {
      id: "need-T3-availability",
      number: 4,
      question: needQuestionText(need),
      choice: "Not yet",
      at: opened,
    }
    const history: AnsweredQuestion[] = [
      ...answers(),
      availability,
      {
        id: "need-T3-business",
        number: 5,
        question: "Which export formats must remain supported?",
        choice: "CSV and JSON",
        at: opened + 1,
      },
      {
        ...availability,
        id: "project-service",
        number: 6,
        choice: "Keep the existing project service",
      },
      {
        ...availability,
        id: "need-T4-no-record",
        number: 7,
        choice: "A separate project decision",
      },
      {
        ...availability,
        id: "need-T3-before-record",
        number: 8,
        at: opened - 1,
        choice: "A decision predating this prerequisite",
      },
    ]
    await writeAnswered(f.ctx, task, history)
    expect(await captureTaskLessons(f.ctx, task, f.service)).toEqual({
      saved: 8,
      unchanged: 0,
      failed: 0,
    })
    const lessons = await f.lessons()
    expect(lessons.filter((lesson) => lesson.kind === "decision")).toHaveLength(6)
    const contents = await Promise.all(lessons.map((lesson) => f.service.read(lesson.id)))
    expect(contents.some((lesson) => lesson.content.includes("CSV and JSON"))).toBe(true)
    expect(contents.some((lesson) => lesson.content.includes("Decided with you: Not yet"))).toBe(
      false,
    )
    expect(await answeredQuestions(f.ctx, task)).toEqual(history)
    need.state = "resolved"
    need.resolved = opened + 3
    await record()
    const updated = [...history, { ...availability, choice: "Done, it's set", at: opened + 2 }]
    await writeAnswered(f.ctx, task, updated)
    expect(await captureTaskLessons(f.ctx, task, f.service)).toEqual({
      saved: 0,
      unchanged: 8,
      failed: 0,
    })
    expect(await answeredQuestions(f.ctx, task)).toEqual(updated)
    expect(await f.lessons()).toHaveLength(8)
  } finally {
    await f.close()
  }
})

test("a changed answer updates its lesson as a new revision", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Export rows")
    await captureTaskLessons(f.ctx, task, f.service)
    const before = (await f.lessons()).find((lesson) => lesson.title === "Where does the cap live?")
    await writeAnswered(f.ctx, task, [
      answers()[0] as AnsweredQuestion,
      { ...(answers()[1] as AnsweredQuestion), choice: "src/csv.ts" },
    ])
    expect(await captureTaskLessons(f.ctx, task, f.service)).toEqual({
      saved: 1,
      unchanged: 3,
      failed: 0,
    })
    const after = await f.service.read(before?.id as string)
    expect(after.revision).toBe(2)
    expect(after.content).toContain("src/csv.ts")
    expect(await f.lessons()).toHaveLength(4)
  } finally {
    await f.close()
  }
})

test("only the latest answer to a question is captured, and a withdrawn one is not", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Export rows")
    const [first, second] = answers() as [AnsweredQuestion, AnsweredQuestion]
    const withdrawn: AnsweredQuestion = {
      ...first,
      choice: "(answer withdrawn; question reopened)",
      reopened: true,
      at: 4,
    }
    // Undone, then answered again: the same id holds three history entries.
    await writeAnswered(f.ctx, task, [
      second,
      first,
      withdrawn,
      { ...first, choice: "20,000 rows", at: 5 },
    ])
    expect(await captureTaskLessons(f.ctx, task, f.service)).toEqual({
      saved: 4,
      unchanged: 0,
      failed: 0,
    })
    expect(await captureTaskLessons(f.ctx, task, f.service)).toEqual({
      saved: 0,
      unchanged: 4,
      failed: 0,
    })
    const rows = (await f.lessons()).filter((lesson) => lesson.title.startsWith("Which row cap"))
    expect(rows).toHaveLength(1)
    expect((await f.service.read(rows[0]?.id as string)).content).toContain("20,000 rows")
    // Withdrawn and not answered again: nothing of it is a lesson.
    await writeAnswered(f.ctx, task, [second, first, withdrawn])
    expect(await captureTaskLessons(f.ctx, task, f.service)).toEqual({
      saved: 0,
      unchanged: 3,
      failed: 0,
    })
  } finally {
    await f.close()
  }
})

test("a save that fails is retried next time, and only that one", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Export rows")
    const failing = {
      ...f.service,
      store: async (input: Parameters<typeof f.service.store>[0]) => {
        if (input.title.startsWith("Where does")) throw new Error("fixture save failed")
        return f.service.store(input)
      },
    }
    expect(await captureTaskLessons(f.ctx, task, failing)).toEqual({
      saved: 3,
      unchanged: 0,
      failed: 1,
    })
    expect(await captureTaskLessons(f.ctx, task, f.service)).toEqual({
      saved: 1,
      unchanged: 3,
      failed: 0,
    })
    expect(await f.lessons()).toHaveLength(4)
  } finally {
    await f.close()
  }
})

test("two tasks answering the same question keep two lessons", async () => {
  const f = await fixture()
  try {
    const first = await f.prepare("Export rows")
    const second = await f.prepare("Export columns")
    expect(second.slug).not.toBe(first.slug)
    await captureTaskLessons(f.ctx, first, f.service)
    await captureTaskLessons(f.ctx, second, f.service)
    const decisions = (await f.lessons()).filter(
      (lesson) => lesson.title === "Where does the cap live?",
    )
    expect(decisions).toHaveLength(2)
    expect(new Set(decisions.map((lesson) => lesson.id)).size).toBe(2)
  } finally {
    await f.close()
  }
})

test("a lesson the person retired stays retired after its source changes", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Export rows")
    await captureTaskLessons(f.ctx, task, f.service)
    const retired = (await f.lessons()).find(
      (lesson) => lesson.title === "Where does the cap live?",
    )
    await f.service.retire(retired?.id as string, false)
    await writeAnswered(f.ctx, task, [
      answers()[0] as AnsweredQuestion,
      { ...(answers()[1] as AnsweredQuestion), choice: "src/csv.ts" },
    ])
    const counts = await captureTaskLessons(f.ctx, task, f.service)
    expect(counts).toMatchObject({ saved: 0, failed: 0 })
    expect((await f.service.read(retired?.id as string)).state).toBe("retired")
    expect((await f.lessons()).filter((lesson) => lesson.title === retired?.title)).toHaveLength(1)
    expect(await captureTaskLessons(f.ctx, task, f.service)).toMatchObject({ saved: 0, failed: 0 })
  } finally {
    await f.close()
  }
})

test("a task accepted without passing checks saves its fixes and discoveries as unverified", async () => {
  const f = await fixture("shipped_red")
  try {
    const task = await f.prepare("Export rows")
    await captureTaskLessons(f.ctx, task, f.service)
    const read = async (kind: string) => {
      const row = (await f.lessons()).find((lesson) => lesson.kind === kind)
      return f.service.read(row?.id as string)
    }
    for (const kind of ["bugfix", "discovery"]) {
      const lesson = await read(kind)
      expect(lesson.content).not.toContain("Not verified by passing checks.")
      expect(lesson.evidence).toBeNull()
    }
    expect((await read("decision")).content).not.toContain("Not verified by passing checks.")
  } finally {
    await f.close()
  }
})

test("capture makes reviewer links relative before clipping and keeps titles on whole words", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Memory capture privacy")
    const root = "/Users/example/repos/project"
    const subject =
      "Give timeouts a bounded cancellation path so delayed lookups cannot retain a service after the caller has already finished waiting"
    await f.ctx.fs.writeFile(
      reviewFile(task, "verify"),
      `REVISE: 1 item\n\n1. [P2] [memory-session.ts:239](${root}/src/memory-session.ts:239) — **${subject}**. More context.\n   Answer: Taken · fixed in \`${root}/src/memory-session.ts:239\`\n`,
    )
    await captureTaskLessons(
      f.ctx,
      { ...task, repoRoot: root },
      {
        ...f.service,
        registerProject: (input) => f.service.registerProject({ ...input, root: f.root }),
      },
    )
    const row = (await f.lessons()).find((lesson) => lesson.kind === "bugfix")
    expect(row).toBeDefined()
    const record = await f.service.read(row?.id as string)
    // The title is the finding's sentence; its location stays in the content and files.
    expect(record.title).toBe(
      "Give timeouts a bounded cancellation path so delayed lookups cannot retain a service after the caller has already",
    )
    expect(record.content).toStartWith("src/memory-session.ts:239 — Give timeouts")
    expect(record.content).toContain("Fixed: fixed in src/memory-session.ts:239")
    expect(`${record.title}\n${record.content}`).not.toMatch(/\/Users\/|\[P2\]|\]\(|\*\*|`/)
    // The files its text names are its files, so a later change to them marks it.
    expect(record.files).toEqual(["src/memory-session.ts"])
  } finally {
    await f.close()
  }
})

test("a captured title drops the code locations, priority and card ids it opens with", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Readable titles")
    await f.ctx.fs.writeFile(
      reviewFile(task, "verify"),
      [
        "REVISE: 5 items",
        "",
        "1. `src/a.ts:90-97` & `src/b.ts:3`: retry loop never stops. It spins on a closed socket.",
        "   Answer: Taken · the loop now stops after three tries",
        "2. P2 · Cache key ignores locale.",
        "   Answer: Taken · the key now includes the locale",
        "3. P2P sync drops the last frame.",
        "   Answer: Taken · the frame is flushed",
        // A bare id without its separator is a name, and a file without a path or line a word.
        "4. T3 Code toolbar overlaps the table.",
        "   Answer: Taken · the toolbar wraps",
        "5. Node.js: the engine pins version 22.",
        "   Answer: Taken · the pin is in package.json",
        "",
      ].join("\n"),
    )
    await appendEvent(f.ctx, task, {
      event: "plan_amended",
      by: "agent",
      changed: ["01-plan.md"],
      note: "T5, T6 (amended): the CSV writer streams rows (T7).",
    })
    await captureTaskLessons(f.ctx, task, f.service)
    const titles = (await f.lessons()).map((lesson) => lesson.title)
    expect(titles).toContain("Retry loop never stops.")
    expect(titles).toContain("Cache key ignores locale.")
    expect(titles).toContain("P2P sync drops the last frame.")
    expect(titles).toContain("T3 Code toolbar overlaps the table.")
    expect(titles).toContain("Node.js: the engine pins version 22.")
    expect(titles).toContain("The CSV writer streams rows.")
    const fix = (await f.lessons()).find((lesson) => lesson.title === "Retry loop never stops.")
    const record = await f.service.read(fix?.id as string)
    expect(record.content).toContain("src/a.ts:90-97 & src/b.ts:3")
  } finally {
    await f.close()
  }
})

test("the person's own amendment is kept like their answer: a private, tagged decision", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Person amends")
    await appendEvent(f.ctx, task, {
      event: "plan_amended",
      by: "user",
      changed: ["01-plan.md"],
      note: "Exports keep the header row even when empty.",
    })
    // The amendment sends Verify back to the agents; their next judgement returns it to the person.
    await appendEvent(f.ctx, task, { event: "verify_result", passed: true, iteration: 2 })
    await captureTaskLessons(f.ctx, task, f.service)
    const saved = (await f.lessons()).filter((lesson) => lesson.title.startsWith("Exports keep"))
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({
      kind: "decision",
      tags: ["answer"],
      visibility: "private",
      shared: false,
    })
    // The agent's amendment of the fixture is unchanged: a discovery, untagged.
    const agent = (await f.lessons()).find((lesson) => lesson.title === NOTE)
    expect(agent).toMatchObject({ kind: "discovery", tags: [] })
  } finally {
    await f.close()
  }
})

// Outline T10: "A path outside the repository is never a file; at most 32 files". Passing every
// path the text names would keep `../shared/config.ts` and all 40 names.
test("a captured lesson's files leave out paths outside the repository and stop at 32", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Many files")
    await writeAnswered(f.ctx, task, [])
    const named = Array.from({ length: 40 }, (_, n) => `src/m${n}.ts`).join(" ")
    await f.ctx.fs.writeFile(
      reviewFile(task, "verify"),
      `REVISE: 1 item\n\n1. Exports skip the row cap.\n   Answer: Taken · the cap applies first in ../shared/config.ts and ${named}\n`,
    )
    await captureTaskLessons(f.ctx, task, f.service)
    const row = (await f.lessons()).find((lesson) => lesson.kind === "bugfix")
    expect(row).toBeDefined()
    const record = await f.service.read(row?.id as string)
    expect(record.files.some((file) => file.includes(".."))).toBe(false)
    expect(record.files).toHaveLength(32)
    expect(record.files[0]).toBe("src/m0.ts")
  } finally {
    await f.close()
  }
})

test("automatic capture skips personal paths outside the repository without saving a redacted claim", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Private paths")
    await writeAnswered(f.ctx, task, [
      {
        id: "private",
        question: "Where is the scratch file?",
        number: 1,
        choice: "/Users/example/private/note.txt",
        at: 1,
      },
    ])
    await f.ctx.fs.writeFile(reviewFile(task, "verify"), "REVISE: 0 items\n")
    expect(await captureTaskLessons(f.ctx, task, f.service)).toEqual({
      saved: 1,
      unchanged: 0,
      failed: 0,
    })
    const rows = await f.lessons()
    expect(rows.map((row) => row.kind)).toEqual(["discovery"])
  } finally {
    await f.close()
  }
})

test("a skipped finding keeps later capture keys stable and cannot suppress useful records", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Mixed reviewer records")
    await f.ctx.fs.writeFile(
      reviewFile(task, "verify"),
      [
        "REVISE: 3 items",
        "",
        "1. [P1] Read [private.md](/home/example/private.md) before changing the parser.",
        "   Answer: Taken · read it",
        "2. [P2] Shared modules must not import from bun. Use node: imports to preserve the browser bundle.",
        "   Answer: Taken · switched the import",
        "3. Keep escaped text intact.",
        "   Answer: Taken · the parser preserves \\n and \\t in source strings",
        "",
      ].join("\n"),
    )
    expect(await captureTaskLessons(f.ctx, task, f.service)).toEqual({
      saved: 5,
      unchanged: 0,
      failed: 0,
    })
    const rows = await f.lessons()
    expect(
      rows.find((row) => row.title === "Shared modules must not import from bun."),
    ).toBeDefined()
    const escapes = rows.find((row) => row.title === "Keep escaped text intact.")
    expect((await f.service.read(escapes?.id as string)).content).toContain("preserves \\n and \\t")
    const captured = JSON.parse(
      await f.ctx.fs.readFile(join(task.runtimeDir, "memory-captured.json")),
    )
    expect(Object.keys(captured.keys)).not.toContain("review:verify:1")
    expect(Object.keys(captured.keys)).toContain("review:verify:2")
    expect(Object.keys(captured.keys)).toContain("review:verify:3")
    expect(await captureTaskLessons(f.ctx, task, f.service)).toEqual({
      saved: 0,
      unchanged: 5,
      failed: 0,
    })
  } finally {
    await f.close()
  }
})

test("technical verification eligibility is separate from the content digest", async () => {
  const f = await fixture("shipped_red")
  try {
    const task = await f.prepare("Accepted then checked")
    const store = spyOn(f.service, "store")
    await captureTaskLessons(f.ctx, task, f.service)
    const before = (await f.lessons()).map((row) => row.id).sort()
    expect(store.mock.calls.filter(([input]) => input.unverified === true)).toHaveLength(2)
    store.mockClear()
    await appendEvent(f.ctx, task, { event: "verify_result", passed: true, iteration: 2 })
    expect(await captureTaskLessons(f.ctx, task, f.service)).toEqual({
      saved: 2,
      unchanged: 2,
      failed: 0,
    })
    expect(store.mock.calls.every(([input]) => input.unverified === undefined)).toBe(true)
    expect((await f.lessons()).map((row) => row.id).sort()).toEqual(before)
    store.mockRestore()
  } finally {
    await f.close()
  }
})

test("capture cannot save sources from a task still being implemented", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Not ready")
    expect(await captureTaskLessons(f.ctx, { ...task, stage: "implement" }, f.service)).toEqual({
      saved: 0,
      unchanged: 0,
      failed: 0,
    })
    expect(await f.lessons()).toEqual([])
  } finally {
    await f.close()
  }
})

test("a private amendment cannot rename a useful amendment captured in the same millisecond", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Amendment keys")
    for (const note of [
      "Inspect /Users/example/private.txt first.",
      "Use a streaming CSV writer. Preserve `__dirname` in generated paths.",
    ]) {
      await appendEvent(f.ctx, task, { event: "plan_amended", by: "agent", ts: 1, note })
    }
    await captureTaskLessons(f.ctx, task, f.service)
    const row = (await f.lessons()).find((lesson) => lesson.title === "Use a streaming CSV writer.")
    expect(row).toBeDefined()
    expect((await f.service.read(row?.id as string)).content).toBe(
      "Use a streaming CSV writer. Preserve __dirname in generated paths.",
    )
    const captured = JSON.parse(
      await f.ctx.fs.readFile(join(task.runtimeDir, "memory-captured.json")),
    )
    expect(Object.keys(captured.keys)).not.toContain("amend:1")
    expect(Object.keys(captured.keys)).toContain("amend:1.5")
  } finally {
    await f.close()
  }
})

test("a task that passed its checks saves its fixes without the unverified line", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Export rows")
    await captureTaskLessons(f.ctx, task, f.service)
    const row = (await f.lessons()).find((lesson) => lesson.kind === "bugfix")
    expect((await f.service.read(row?.id as string)).content).not.toContain(
      "Not verified by passing checks.",
    )
  } finally {
    await f.close()
  }
})

test("every reply in the person's review captures, the ship step once more, and a failure never changes the reply", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Export rows")
    const reply = (phase: string) =>
      ok({ phase, task: task.slug, instructions: "Review it.", then_do: "qualitylayer next" })
    for (let n = 0; n < 2; n++) {
      const result = await withTaskMemory(f.ctx, reply("verify"))
      expect(result.ok && (result.data as { then_do: string }).then_do).toBe("qualitylayer next")
    }
    expect(await f.lessons()).toHaveLength(4)
    // A late amendment is captured by the ship step.
    await appendEvent(f.ctx, task, {
      event: "plan_amended",
      by: "agent",
      changed: ["01-plan.md"],
      note: "The CSV writer streams rows now.",
    })
    const shipped = await advance(f.ctx, task, "gate_approved")
    if (!shipped.ok) throw new Error(shipped.error.message)
    const ship = reply("ship")
    await withTaskMemory(f.ctx, ship)
    expect(await f.lessons()).toHaveLength(5)
    // A capture file that cannot be read is recorded as an issue; the reply keeps its next command.
    await rm(join(task.runtimeDir, "memory-captured.json"), { force: true })
    await mkdir(join(task.runtimeDir, "memory-captured.json"))
    const failed = await withTaskMemory(f.ctx, ship)
    expect(failed.ok && (failed.data as { memory_issue?: string }).memory_issue).toBeDefined()
    expect(failed.ok && (failed.data as { then_do: string }).then_do).toBe("qualitylayer next")
  } finally {
    await f.close()
  }
})

test("unavailable memory leaves a Verify reply as it was", async () => {
  const f = await fixture()
  const blocked = spyOn(await import("../../src/memory-runtime.ts"), "projectMemory")
  blocked.mockRejectedValue(new Error("fixture memory blocked"))
  try {
    const task = await f.prepare("Export rows")
    const result = await withTaskMemory(
      f.ctx,
      ok({
        phase: "verify",
        task: task.slug,
        instructions: "Review it.",
        then_do: "qualitylayer next",
      }),
    )
    expect(result.ok && (result.data as { then_do: string }).then_do).toBe("qualitylayer next")
    expect(result.ok && (result.data as { instructions: string }).instructions).toBe("Review it.")
  } finally {
    blocked.mockRestore()
    await f.close()
  }
})

test("the person's own answers are tagged, private and never published; findings and amendments are unchanged", async () => {
  const f = await fixture()
  try {
    const task = await f.prepare("Export rows")
    await captureTaskLessons(f.ctx, task, f.service)
    const saved = await f.lessons()
    const answered = saved.filter((lesson) => lesson.kind === "decision")
    expect(answered).toHaveLength(2)
    for (const lesson of answered) {
      expect(lesson.tags).toEqual(["answer"])
      expect(lesson.visibility).toBe("private")
      expect(lesson.shared).toBe(false)
    }
    for (const lesson of saved.filter((lesson) => lesson.kind !== "decision"))
      expect(lesson.tags).toEqual([])
    // A changed answer is saved again, and stays private.
    const [first] = answers()
    if (!first) throw new Error("fixture answers are missing")
    await writeAnswered(f.ctx, task, [{ ...first, choice: "20,000 rows" }])
    await captureTaskLessons(f.ctx, task, f.service)
    expect((await f.lessons()).filter((lesson) => lesson.tags.includes("answer"))).toHaveLength(2)
  } finally {
    await f.close()
  }
})
