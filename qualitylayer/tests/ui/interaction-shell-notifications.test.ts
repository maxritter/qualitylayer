import { expect, test } from "bun:test"
import { notificationsOf } from "../../src/core/interaction-shell/notifications.ts"
import { present } from "../helpers/present"
import { summary } from "../helpers/uiFixtures.ts"

for (const answers of ["app", "terminal"] as const)
  test(`gate-tied question notifications follow approvals when questions are in ${answers}`, () => {
    const approvals = answers === "app" ? "terminal" : "app"
    const task = summary({
      id: `gate-side-${answers}`,
      stage: "plan",
      answers,
      approvals,
      action: null,
      openItems: 0,
    })
    const question = {
      id: "gate-call",
      number: 1,
      question: "Use the task ledger?",
      asked: 100,
      choices: [{ label: "Yes" }],
      recommended: 0,
      settles: ["plan:decision:d1"],
    }
    const batch = {
      id: "gate-batch",
      asked: 100,
      agent: "codex",
      session: null,
      questions: [question],
      links: [],
    }
    expect(
      notificationsOf([task], 200, { [task.id]: batch }).map((note) => note.target.itemId),
    ).toEqual(approvals === "app" ? [question.id] : [])
  })

test("Terminal tasks contribute no shell notifications while App tasks retain their current turn", () => {
  const app = summary({ id: "app", action: "review" })
  const terminal = summary({ id: "terminal", answers: "terminal", action: "review" })
  expect(notificationsOf([app, terminal]).map((n) => n.target.taskId)).toEqual(["app"])
})

test("a split task tells only its App side: an approval here, nothing when the approval is in the agent", () => {
  const approvalsHere = summary({
    id: "approvals-here",
    answers: "terminal",
    approvals: "app",
    action: "review",
  })
  const approvalsThere = summary({
    id: "approvals-there",
    answers: "app",
    approvals: "terminal",
    action: "review",
  })
  const notes = notificationsOf([approvalsHere, approvalsThere])
  expect(notes.map((n) => n.target.taskId)).toEqual(["approvals-here"])
  expect(notes[0]?.text).toContain("Ready for your approval")
})

test("a native permission wait stays in the in-app inbox until native progress clears it", () => {
  const task = summary({ action: null, openItems: 0, stage: "implement" })
  task.live = {
    needs: [],
    progress: null,
    refusal: null,
    question: null,
    signals: {
      agent: "copilot",
      hook: null,
      tool: null,
      transcript: 100,
      cli: null,
      question: null,
      process: "alive",
      end: { kind: "permission", at: 100 },
      agents: [],
    },
  }
  expect(notificationsOf([task], 200)[0]).toMatchObject({
    target: { itemId: "permission" },
    at: 100,
  })
  present(task.live.signals, "task.live.signals").hook = {
    at: 300,
    event: "PostToolUse",
    words: "File written",
  }
  expect(notificationsOf([task], 300)).toEqual([])
})

test("closed and handed-back tasks never create waiting notifications", () => {
  const active = summary({ id: "active", action: "review" })
  const shipped = summary({ id: "shipped", stage: "shipped", action: "review" })
  const abandoned = summary({ id: "abandoned", stage: "abandoned", action: "review" })
  const handed = summary({
    id: "handed",
    action: "review",
    handedBack: { words: "Rename a heading", reason: "One heading", prompt: "Rename the heading." },
  })
  expect(notificationsOf([active, shipped, abandoned, handed]).map((n) => n.target.taskId)).toEqual(
    ["active"],
  )
})
for (const stage of ["implement", "verify"] as const)
  test(`the bell retains an actual question on ${stage}`, () => {
    const task = summary({ id: `p~${stage}`, stage, action: null, openItems: 0 })
    const q = {
      id: "q-live",
      number: 1,
      question: "Which test account?",
      asked: 100,
      choices: [{ label: "Sandbox" }],
      recommended: 0,
    }
    const batch = {
      id: "b-live",
      asked: 100,
      agent: "codex",
      session: null,
      questions: [q],
      links: [],
    }
    expect(
      notificationsOf([task], 200, { [task.id]: batch }).map((note) => note.target.itemId),
    ).toEqual([q.id])
  })
