// The demonstration's address reaches states the App Model shows and no ordinary click does: a failing
// answer, the server gone, theme and notification settings fixed, a task that decides in its terminal,
// the conversation still connecting, Verify's review and its
// recheck, and a build stopped with nothing to answer. Each one is demo only: with no such address
// the API is the one it was.

import { afterEach, describe, expect, test } from "bun:test"
import { createDemoRunAdapter, demoRun } from "../../src/ui/demo/agent-window.ts"
import { createDemoApi } from "../../src/ui/demo/api.ts"
import { withDemoConfig } from "../../src/ui/demo/config.ts"
import { withDemoFailures } from "../../src/ui/demo/fail.ts"
import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"

const world = () => createDemoApi(() => {}, "plan", {}, "plan-approve")
const BILLING = DEMO_TASK_ID

describe("the last question before the page is drawn, and the Plan that waits", () => {
  test("each option carries its own facts, evidence and diagram, and either one settles it", async () => {
    for (const choice of [0, 1]) {
      const { api } = createDemoApi(() => {}, "plan", {}, "plan-decide")
      const question = (await api.task(BILLING)).question
      if (!question) throw new Error("missing the open question")
      expect(question).toMatchObject({ grade: 3, recommended: 0 })
      expect(question.choices).toHaveLength(2)
      for (const option of question.choices) {
        expect(option.facts?.length).toBeGreaterThan(0)
        expect(option.evidence?.length).toBeGreaterThan(0)
        expect(option.diagram).toContain("flowchart LR")
      }
      await api.answerQuestion(BILLING, { id: question.id, choice })
      const answered = await api.task(BILLING)
      expect(answered.question).toBeNull()
      expect(answered.answeredQuestions?.find((answer) => answer.id === question.id)?.choice).toBe(
        question.choices[choice]?.label,
      )
    }
  })

  test("a Plan ready for approval has no open question and nothing of the build", async () => {
    const ready = await createDemoApi(() => {}, "plan", {}, "plan-approve").api.task(BILLING)
    expect(ready.question ?? null).toBeNull()
    expect(
      ready.answeredQuestions?.find((answer) => answer.id === "plan-limit-call"),
    ).toMatchObject({ delivered: true, via: "app" })
    const light = await createDemoApi(() => {}, "plan", {}, "plan-light").api.task(BILLING)
    // The slices and cards are Implement's: nothing of it is written before the approval.
    for (const task of [ready, light])
      expect(task.files.find((file) => file.role === "implement")?.exists).toBe(false)
  })
})

describe("fixed settings", () => {
  test("a theme and the notifications are read as asked, and nothing is stored", async () => {
    const { api } = world()
    const plain = await api.config()
    const asked = withDemoConfig(api, "?theme=dark&notifications=on")
    const config = await asked.config()
    expect(config.theme).toBe("dark")
    expect(config.notifications).toMatchObject({
      gateOpened: true,
      taskFinished: true,
      sound: true,
    })
    expect(await api.config()).toEqual(plain)
  })

  test("a value that is not asked for leaves the API as it is", () => {
    const { api } = world()
    expect(withDemoConfig(api, "")).toBe(api)
    expect(withDemoConfig(api, "?theme=pink&notifications=off&answers=app")).toBe(api)
  })

  test("a task decided in the terminal says so", async () => {
    const { api } = world()
    const read = await withDemoConfig(api, "?answers=terminal").task(BILLING)
    expect(read.answers).toBe("terminal")
    expect((await api.task(BILLING)).answers).toBe("app")
  })
})

describe("a call that fails", () => {
  test("?fail=answer refuses a question's answer in its own words", async () => {
    const { api } = world()
    const failing = withDemoFailures(api, "?fail=answer")
    await expect(failing.answerQuestion(BILLING, { id: "q", choice: 0 })).rejects.toThrow(
      "Couldn't send. Your answer and files are kept.",
    )
    expect(withDemoFailures(api, "?fail=nothing")).toEqual(api)
    expect(withDemoFailures(api, "")).toBe(api)
  })
})

describe("the conversation still connecting", () => {
  const search = (value: string) =>
    Object.defineProperty(globalThis, "location", {
      value: { search: value },
      configurable: true,
      writable: true,
    })
  afterEach(() => {
    Reflect.deleteProperty(globalThis, "location")
  })

  test("?conversation=connecting holds the first read open", async () => {
    search("?conversation=connecting")
    const adapter = createDemoRunAdapter("starting")
    const read = adapter.conversation?.(demoRun("starting"), undefined)
    const held = Symbol("held")
    expect(
      await Promise.race([read, new Promise((resolve) => setTimeout(resolve, 60, held))]),
    ).toBe(held)
  })

  test("without it the conversation is read at once", async () => {
    search("")
    const adapter = createDemoRunAdapter("plan-ready")
    const read = await adapter.conversation?.(demoRun("plan-ready"), undefined)
    expect(read?.events.length).toBeGreaterThan(0)
  })
})

describe("the illustrative session settings boundary", () => {
  const search = (value: string) =>
    Object.defineProperty(globalThis, "location", {
      value: { search: value },
      configurable: true,
    })
  afterEach(() => Reflect.deleteProperty(globalThis, "location"))

  test("the opt-in completed turn retains Copilot settings through the adapter roundtrip", async () => {
    search("?native-agent=copilot&session-settings=ready")
    const adapter = createDemoRunAdapter("plan-ready")
    const [run] = await adapter.list()
    if (!run) throw new Error("Missing illustrative run")
    expect(run.agent).toBe("copilot")
    expect(run.canRestart).toBe(true)
    const conversation = await adapter.conversation?.(run, undefined)
    expect(conversation?.state).toBe("idle")
    expect(conversation?.workers).toEqual([])
    const changed = await adapter.control(run.id, {
      action: "restart",
      generation: run.generation,
      settings: { perm: "bypass", permMode: "bypass" },
      confirmBypass: true,
    })
    if (!changed) throw new Error("Missing illustrative settings update")
    expect(changed.settings).toMatchObject({ perm: "bypass", permMode: "bypass" })
    expect(changed.nativeSession).toBe(run.nativeSession)
    expect(changed.status).toBe("running")
    expect((await adapter.list())[0]?.settings).toEqual(changed.settings)
  })

  test("ordinary stories keep their active-turn boundary", async () => {
    search("?native-agent=copilot")
    const adapter = createDemoRunAdapter("plan-ready")
    const [run] = await adapter.list()
    if (!run) throw new Error("Missing illustrative run")
    expect(run.canRestart).toBe(false)
    expect(run.canChangePermission).toBeUndefined()
    expect((await adapter.conversation?.(run, undefined))?.state).toBe("working")
    await expect(
      adapter.control(run.id, { action: "restart", generation: run.generation }),
    ).rejects.toThrow("The turn has not ended")
  })
})

describe("the review after the last round", () => {
  for (const moment of ["verify", "verify-outside"] as const)
    test(`${moment} leaves nothing for the person but the decision`, async () => {
      const task = await createDemoApi(() => {}, "plan", {}, moment).api.task(BILLING)
      expect(task.items?.filter((item) => item.state === "open")).toEqual([])
      expect(task.stops?.verify?.proof.every((row) => row.state === "proven")).toBe(true)
    })

  test("verify-rechecking rechecks feedback in Verify while Approve stays and saves", async () => {
    const task = await createDemoApi(() => {}, "plan", {}, "verify-rechecking").api.task(BILLING)
    expect(task.stage).toBe("verify")
    expect(task.verifyMode).toBe("rechecking")
    expect(task.reviewFix).toBe("judge")
    expect(task.review?.openItems).toEqual([])
    // The final gate stays valid while the agents recheck (contract 3.2).
    expect(task.gate).toMatchObject({ target: "final", decision: "pending" })
    expect(task.action).toBe("final")
    expect(task.session?.state).toBe("busy")
    expect(task.changesRequested?.notes).toMatchObject([{ state: "done" }])
  })
})
