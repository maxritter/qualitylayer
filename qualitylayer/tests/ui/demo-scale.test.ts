import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
// `?scale=large` is the demo with the amounts of data a big team has (src/ui/demo/scale.ts): a
// test pins its numbers, that it does not move from one read to the next, and that an address
// without it leaves the API as it was.

import { describe, expect, test } from "bun:test"
import { NATIVE_AGENTS } from "../../src/core/agents/ids.ts"
import { notificationsOf } from "../../src/core/interaction-shell/notifications.ts"
import type { QuestionBatch } from "../../src/interaction/contracts.ts"
import { createDemoApi } from "../../src/ui/demo/api.ts"
import { LARGE, largeAsked, withLargeData } from "../../src/ui/demo/scale.ts"
import { TASK_AGENT_FILES, TASK_FILES } from "../../src/ui/demo/task/index.ts"
import type { Moment } from "../../src/ui/demo/task/moments.ts"
import { SLICES } from "../../src/ui/demo/task/story-data.ts"

const BILLING = DEMO_TASK_ID
const LARGE_ADDRESS = "?scale=large"

const large = (moment: Moment = "plan-approve") =>
  withLargeData(createDemoApi(() => {}, "plan", {}, moment).api, LARGE_ADDRESS)

describe("the address", () => {
  test("only ?scale=large asks for it", () => {
    expect(largeAsked("?scale=large")).toBe(true)
    expect(largeAsked("?moment=now&scale=large")).toBe(true)
    expect(largeAsked("")).toBe(false)
    expect(largeAsked("?scale=small")).toBe(false)
  })

  test("without it the API is the one it was", async () => {
    const { api } = createDemoApi(() => {}, "plan", {}, "plan-approve")
    expect(withLargeData(api, "")).toBe(api)
    expect(withLargeData(api, "?theme=dark&scale=huge")).toBe(api)
    expect(await withLargeData(api, "").projects()).toHaveLength(4)
    expect(await api.tasks()).toHaveLength(16)
  })
})

describe("projects and tasks", () => {
  test("12 projects and about 90 tasks, each with its own name", async () => {
    const api = large()
    const projects = await api.projects()
    expect(projects).toHaveLength(LARGE.projects)
    expect(projects.some((project) => project.name.length > 40)).toBe(true)
    const tasks = await api.tasks()
    expect(tasks.length).toBeGreaterThanOrEqual(LARGE.tasks)
    expect(new Set(tasks.map((task) => task.id)).size).toBe(tasks.length)
    const known = new Set(projects.map((project) => project.id))
    for (const task of tasks) expect(known.has(task.project)).toBe(true)
  })

  test("the tasks are in every state", async () => {
    const tasks = await large().tasks()
    // Four of the demo's own tasks and four generated ones (two at plan-approve, two at verify) wait on
    // a gate.
    expect(
      tasks.filter((task) => task.gate !== null && !task.gate.settled).length,
    ).toBeGreaterThanOrEqual(8)
    expect(tasks.filter((task) => task.session?.state === "busy").length).toBeGreaterThan(8)
    expect(
      tasks.filter((task) => task.stage === "shipped" && !task.archived).length,
    ).toBeGreaterThan(5)
    expect(tasks.filter((task) => task.archived).length).toBeGreaterThan(8)
    expect(tasks.some((task) => task.live?.signals?.process === "gone")).toBe(true)
    expect(
      tasks.some(
        (task) =>
          task.live?.signals?.process === "alive" &&
          task.session?.state === "busy" &&
          Date.now() - (task.session?.heartbeat ?? 0) > 60_000,
      ),
    ).toBe(true)
  })

  test("titles are 60 to 90 characters, branches are long and pull requests are in the thousands", async () => {
    const own = new Set(
      (await createDemoApi(() => {}, "plan", {}, "plan-approve").api.tasks()).map((t) => t.id),
    )
    const generated = (await large().tasks()).filter((task) => !own.has(task.id))
    expect(generated.length).toBe(LARGE.tasks - own.size)
    for (const task of generated) {
      expect(task.title.length).toBeGreaterThanOrEqual(60)
      expect(task.title.length).toBeLessThanOrEqual(90)
      expect(task.branch?.length ?? 0).toBeGreaterThan(40)
    }
    const numbers = generated.flatMap((task) =>
      task.pullRequest === undefined ? [] : [task.pullRequest.number],
    )
    expect(numbers.length).toBeGreaterThan(5)
    for (const number of numbers) expect(number).toBeGreaterThanOrEqual(1000)
  })

  test("a generated task opens whole, with documents of its own", async () => {
    const api = large()
    const task = (await api.tasks()).find(
      (t) =>
        t.stage === "verify" && t.verifyMode === "yours" && t.id !== "export" && t.id !== "sso",
    )
    expect(task).toBeDefined()
    const open = await api.task((task as { id: string }).id)
    expect(open.pages?.length).toBe(3)
    const doc = await api.doc(open.id, TASK_FILES.plan)
    expect(doc.markdown).toContain(`title: ${open.title}\n`)
    const sections = await api.sections(open.id, TASK_FILES.plan)
    expect(sections.name).toBe(TASK_FILES.plan)
    // Its pictures and its change are the demo's one task's, scaled like it.
    expect(await api.artifact(open.id, "artifacts/billing-mode.html")).toContain("<")
    expect((await api.changes(open.id)).files.length).toBeGreaterThanOrEqual(
      LARGE.changedFiles - 10,
    )
    expect((await api.taskArtifacts(open.id)).task.length).toBeGreaterThanOrEqual(12)
  })

  test("the same address gives the same list", async () => {
    const titles = async () => (await large().tasks()).map((task) => `${task.id}|${task.stage}`)
    expect(await titles()).toEqual(await titles())
  })
})

describe("the bell", () => {
  test("60 notifications: a gate, a stop or a batch of questions for each task that waits", async () => {
    const tasks = await large().tasks()
    // The open members of a task's batch are the questions the notifications list.
    const batches = Object.fromEntries(
      tasks.map((task): [string, QuestionBatch | null] => {
        const open = task.batch?.members.filter((member) => member.answer === undefined) ?? []
        return [
          task.id,
          task.batch == null || open.length === 0
            ? null
            : ({
                id: task.batch.id,
                asked: task.created,
                questions: open.map((member) => ({ id: member.id, question: member.text })),
              } as unknown as QuestionBatch),
        ]
      }),
    )
    const rows = notificationsOf(tasks, Date.now(), batches)
    expect(rows.length).toBeGreaterThanOrEqual(60)
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length)
  })
})

describe("the library and the settings lists", () => {
  test("15 projects with 30 artifacts or more, with long names", async () => {
    const overview = await large().artifactsOverview()
    expect(overview.projects).toHaveLength(LARGE.libraryProjects)
    for (const project of overview.projects)
      expect(project.lasting.length).toBeGreaterThanOrEqual(30)
    const titles = overview.projects.flatMap((project) =>
      project.lasting.flatMap((entry) => ("title" in entry ? [entry.title] : [])),
    )
    expect(titles.some((title) => title.length > 60)).toBe(true)
  })

  test("150 lessons, 25 sessions, 8 agents with usage and long model lists", async () => {
    const api = large()
    const memory = api.memory
    expect(memory).toBeDefined()
    expect((await memory?.overview())?.total).toBe(LARGE.lessons)
    expect((await memory?.list({ limit: 20 }))?.total).toBe(LARGE.lessons)
    const sessions = await api.agentSessions?.()
    expect(sessions?.sessions).toHaveLength(LARGE.sessions)
    expect(sessions?.idleCount).toBeGreaterThan(2)
    const usage = await api.usage?.(30)
    expect(
      usage?.agents.filter((agent) => agent.state === "counted" && agent.calls > 0),
    ).toHaveLength(NATIVE_AGENTS.length)
    for (const agent of await api.subagents())
      expect(agent.models.length).toBeGreaterThanOrEqual(20)
  })
})

describe("the three-step task", () => {
  test("a Plan of 30 slices and 120 tasks while the build runs", async () => {
    const api = large("now")
    const task = await api.task(BILLING)
    expect(task.slices).toHaveLength(LARGE.slices)
    expect(task.slices.reduce((n, slice) => n + slice.tasks.length, 0)).toBe(LARGE.planTasks)
    expect(task.progress?.total).toBe(LARGE.planTasks)
    expect(task.progress?.slices).toBe(LARGE.slices)
    expect(task.timeline?.slices).toHaveLength(LARGE.slices)
    const ids = task.slices.flatMap((slice) => slice.tasks.map((t) => t.id))
    expect(new Set(ids).size).toBe(ids.length)
    const cards = await api.doc(BILLING, TASK_AGENT_FILES.implement)
    expect(cards.markdown.match(/^### Slice \d+: /gm)).toHaveLength(LARGE.slices)
    expect(cards.markdown.match(/^#### T\d+ /gm)).toHaveLength(LARGE.planTasks)
  })

  test("25 Done means points, a batch of 8 questions and 40 decisions", async () => {
    const asking = large("plan-q")
    const task = await asking.task(BILLING)
    expect(task.batch?.members).toHaveLength(LARGE.questions)
    const planning = large("plan-approve")
    const text = await planning.doc(BILLING, TASK_FILES.plan)
    expect(text.markdown.match(/^### \d+\. /gm)).toHaveLength(LARGE.doneMeans)
    expect(text.markdown.match(/ql:decide d\d+ /g)).toHaveLength(LARGE.decisions)
    const sections = await planning.sections(BILLING, TASK_FILES.plan)
    expect(sections.name).toBe(TASK_FILES.plan)
  })

  test("Verify has long lists and its review a change of 120 files", async () => {
    const verifying = await large("verify-checking").task(BILLING)
    const done = verifying.checklist?.groups.find((group) => group.id === "done")
    expect(done?.rows).toHaveLength(LARGE.doneMeans)
    const reviewing = large("verify")
    const change = await reviewing.changes(BILLING)
    expect(change.files.length).toBeGreaterThanOrEqual(LARGE.changedFiles - 10)
    const walk = await (
      reviewing as unknown as {
        walkthrough(id: string): Promise<{ points: unknown[]; slices: unknown[] }>
      }
    ).walkthrough(BILLING)
    expect(walk.points).toHaveLength(LARGE.doneMeans)
    expect(walk.slices).toHaveLength(LARGE.slices)
    // A clone's diff is its original's, under its own name.
    const clone = change.files.find((file) => /\/v\d+\//.test(file.path))
    expect(clone).toBeDefined()
    expect(await reviewing.fileDiff(BILLING, (clone as { path: string }).path)).toContain(
      (clone as { path: string }).path,
    )
  })

  test("the pull request has 20 checks and only a held thread, which waits on nobody", async () => {
    const task = await large("pr-threads").task(BILLING)
    expect(task.pullRequest?.threads.map((t) => [t.id, t.outside])).toEqual([["t-outside", true]])
    expect(task.pullRequest?.checks).toHaveLength(LARGE.checks)
    expect(task.pullRequest?.waiting?.threads).toBe(0)
  })

  test("the task is the demo's own without the address", async () => {
    const { api } = createDemoApi(() => {}, "plan", {}, "now")
    const task = await api.task(BILLING)
    expect(task.slices).toHaveLength(SLICES.length)
    expect(task.progress?.total).toBe(SLICES.flatMap((slice) => slice.tasks).length)
  })
})
