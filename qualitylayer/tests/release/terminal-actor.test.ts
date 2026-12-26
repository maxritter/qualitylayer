import { expect, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { present } from "../helpers/present.ts"
import {
  installTerminalDesktopWitness,
  nativeConversationId,
  type TerminalFixtureState,
  terminalFixtureReply,
  terminalReplyKey,
} from "./terminal-actor.ts"

type GateQuestionFixture = TerminalFixtureState & {
  gate: NonNullable<TerminalFixtureState["gate"]>
  question: NonNullable<TerminalFixtureState["question"]>
  items: NonNullable<TerminalFixtureState["items"]>
}

// The retained run-002 API projection, limited to fields this actor consumes. Its current
// approval question is also an open blocking item; the documentary Plan items remain open.
function currentGateQuestion(): GateQuestionFixture {
  const gateId = "d5efca27-e8ab-44b1-bce5-08e36557f820"
  return {
    id: "wordcount-e3de37a871c6~2026-11-14-add-lines-flag",
    answers: "terminal",
    stage: "plan",
    gate: {
      id: gateId,
      target: "01-plan.md",
      opened: 1794637938033,
      decision: "pending",
      locked: null,
    },
    question: {
      id: `review-approve-plan-${gateId}`,
      question: "Approve the Plan?",
      number: 2,
      asked: 1794637945707,
      choices: [{ label: "Approve Plan" }, { label: "Give feedback" }, { label: "Show the Plan" }],
      recommended: 0,
      gate: "01-plan.md",
      gateId,
    },
    items: [
      { id: "plan:question:2", kind: "question", state: "open", blocking: true },
      { id: "plan:done:1", kind: "done", state: "open", blocking: false },
      { id: "plan:decided:1", kind: "decided", state: "open", blocking: false },
      { id: "plan:extra-review:1", kind: "extra-review", state: "open", blocking: false },
    ],
  }
}

test("the actual current approval question does not block its own pending Plan gate", () => {
  const task = currentGateQuestion()
  expect(terminalFixtureReply(task)).toEqual({
    kind: "approval",
    text: "Approve",
    task: task.id,
    stage: "plan",
    gate: "01-plan.md",
    revision: task.gate.id,
  })
})

test("Verify uses the same source-owned Plan-question projection identity", () => {
  const task = currentGateQuestion()
  task.stage = "verify"
  task.gate.target = "final"
  task.question.gate = "final"
  expect(terminalFixtureReply(task)).toEqual({
    kind: "approval",
    text: "Approve",
    task: task.id,
    stage: "verify",
    gate: "final",
    revision: task.gate.id,
  })
})

for (const [name, alter] of [
  [
    "a wrong gate identity",
    (task) => {
      task.question.gateId = "another-gate"
    },
  ],
  [
    "a missing question gate identity",
    (task) => {
      delete task.question.gateId
    },
  ],
  [
    "missing gate identities on both records",
    (task) => {
      delete task.gate.id
      delete task.question.gateId
    },
  ],
  [
    "blank gate identities",
    (task) => {
      task.gate.id = " "
      task.question.gateId = " "
    },
  ],
  [
    "a different gate target",
    (task) => {
      task.question.gate = "final"
    },
  ],
  [
    "a different question number",
    (task) => {
      task.question.number = 3
    },
  ],
  [
    "a zero question number",
    (task) => {
      task.question.number = 0
    },
  ],
  [
    "a fractional question number",
    (task) => {
      task.question.number = 2.5
    },
  ],
  [
    "another projected item identity",
    (task) => {
      present(task.items[0], "task.items[0]").id = "plan:question:3"
    },
  ],
  [
    "another projected item kind",
    (task) => {
      present(task.items[0], "task.items[0]").kind = "confirm"
    },
  ],
  [
    "another blocking item",
    (task) => {
      task.items.push({ id: "other", state: "open", blocking: true })
    },
  ],
  [
    "an unconfirmed human item",
    (task) => {
      task.items.push({ id: "human", kind: "confirm", state: "open", blocking: false })
    },
  ],
  [
    "a change answer",
    (task) => {
      present(task.items[0], "task.items[0]").answer = { kind: "change" }
    },
  ],
  [
    "a fix answer",
    (task) => {
      present(task.items[0], "task.items[0]").answer = { kind: "fix" }
    },
  ],
  [
    "a locked gate",
    (task) => {
      task.gate.locked = "still checking"
    },
  ],
  [
    "a build-stop gate",
    (task) => {
      task.gate.kind = "stop"
    },
  ],
] satisfies [string, (task: GateQuestionFixture) => void][]) {
  test(`${name} cannot use the approval-question exemption`, () => {
    const task = currentGateQuestion()
    alter(task)
    expect(terminalFixtureReply(task)).toBeNull()
  })
}

test("the actor answers the current native question with its exact label, including numeric labels", () => {
  expect(
    terminalFixtureReply({
      id: "fixture",
      answers: "terminal",
      stage: "plan",
      question: {
        id: "q1",
        number: 1,
        asked: 10,
        question: "Which limit?",
        choices: ["2", "3"],
        recommended: 0,
      },
    }),
  ).toEqual({
    kind: "question",
    text: "2",
    task: "fixture",
    stage: "plan",
    question: "q1",
    revision: 10,
  })
})

test("a chosen Not yet confirmation cannot turn into a fixture approval", () => {
  expect(
    terminalFixtureReply({
      id: "fixture",
      answers: "terminal",
      stage: "verify",
      gate: { target: "final", decision: "pending" },
      items: [{ id: "human", kind: "confirm", state: "chosen", answer: { kind: "change" } }],
    }),
  ).toBeNull()
})

test("the native actor reads structured API choice labels instead of coercing objects", () => {
  const task = {
    id: "fixture",
    answers: "terminal",
    stage: "plan",
    question: {
      id: "q1",
      number: 1,
      asked: 10,
      question: "Empty input?",
      choices: [{ label: "0 lines" }, { label: "1 empty line" }],
      recommended: 0,
    },
  }
  expect(terminalFixtureReply(task)?.text).toBe("0 lines")
  expect(() =>
    terminalFixtureReply({
      ...task,
      question: { ...task.question, choices: [{ label: "" }] },
    }),
  ).toThrow("readable label")
})

test("reply identity distinguishes a rewritten question from a repeated pending one", () => {
  const reply = {
    kind: "question" as const,
    text: "2",
    task: "fixture",
    stage: "plan",
    question: "q1",
    revision: 10,
  }
  expect(terminalReplyKey(reply)).toBe(terminalReplyKey({ ...reply }))
  expect(terminalReplyKey(reply)).not.toBe(terminalReplyKey({ ...reply, revision: 11 }))
})

test("only the client's native envelopes can select a resumable conversation", () => {
  const id = "00000000-0000-4000-8000-000000000001"
  expect(
    nativeConversationId("codex", JSON.stringify({ type: "thread.started", thread_id: id })),
  ).toBe(id)
  expect(
    nativeConversationId(
      "claude-code",
      JSON.stringify({ type: "system", subtype: "init", session_id: id }),
    ),
  ).toBe(id)
  expect(
    nativeConversationId(
      "opencode",
      JSON.stringify({ type: "text", sessionID: "ses_fixture123", part: { text: "Hello" } }),
    ),
  ).toBe("ses_fixture123")
  expect(
    nativeConversationId(
      "codex",
      JSON.stringify({ type: "item.completed", item: { text: JSON.stringify({ thread_id: id }) } }),
    ),
  ).toBeNull()
  expect(
    nativeConversationId(
      "opencode",
      JSON.stringify({ type: "tool_use", input: { sessionID: "ses_helper" } }),
    ),
  ).toBeNull()
  expect(
    nativeConversationId(
      "pi",
      JSON.stringify({ type: "message_end", message: { session_id: id } }),
    ),
  ).toBeNull()
  expect(nativeConversationId("codex", "not JSON")).toBeNull()
})

test.skipIf(process.platform === "win32")(
  "the desktop witness records attempted desktop launches without arguments",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "ql-terminal-witness-"))
    try {
      const file = join(dir, "desktop.log")
      installTerminalDesktopWitness(dir, file)
      const child = Bun.spawn([join(dir, "open"), "https://fixture.invalid/private-argument"], {
        stdout: "pipe",
        stderr: "pipe",
      })
      expect(await child.exited).toBe(0)
      expect(await readFile(file, "utf8")).toBe("open\n")
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
)
test("only an unlocked current gate produces a fixture approval", () => {
  expect(
    terminalFixtureReply({
      id: "fixture",
      answers: "terminal",
      stage: "verify",
      gate: {
        target: "final",
        decision: "pending",
        locked: "A required confirmation is still open",
      },
    }),
  ).toBeNull()
  expect(
    terminalFixtureReply({
      id: "fixture",
      answers: "terminal",
      stage: "verify",
      gate: { target: "final", decision: "pending" },
    }),
  ).toEqual({ kind: "approval", text: "Approve", task: "fixture", stage: "verify", gate: "final" })
})
test("an App task or invalid recommendation cannot be reported as terminal acceptance", () => {
  expect(() => terminalFixtureReply({ id: "fixture", answers: "app", stage: "plan" })).toThrow(
    "App-mode",
  )
  expect(() =>
    terminalFixtureReply({
      id: "fixture",
      answers: "terminal",
      stage: "plan",
      question: {
        id: "q",
        number: 1,
        asked: 0,
        question: "Which?",
        choices: ["One"],
        recommended: 4,
      },
    }),
  ).toThrow("valid recommendation")
})

test("Plan calls are answered in the native conversation before its approval", () => {
  expect(
    terminalFixtureReply({
      id: "fixture",
      answers: "terminal",
      stage: "plan",
      gate: { target: "01-plan.md", decision: "pending" },
      items: [
        {
          id: "plan-call",
          state: "open",
          blocking: true,
          call: { options: ["Keep the current command", "Add a new command"], recommended: 0 },
        },
      ],
    }),
  ).toEqual({
    kind: "question",
    text: "Keep the current command",
    task: "fixture",
    stage: "plan",
    question: "plan-call",
  })
})

test("unconfirmed human criteria and build-stop holds never become automatic fixture approvals", () => {
  expect(
    terminalFixtureReply({
      id: "fixture",
      answers: "terminal",
      stage: "verify",
      gate: { target: "final", decision: "pending" },
      items: [{ id: "human", state: "open", blocking: true }],
    }),
  ).toBeNull()
  expect(
    terminalFixtureReply({
      id: "fixture",
      answers: "terminal",
      stage: "verify",
      gate: { kind: "stop", decision: "pending" },
    }),
  ).toBeNull()
})
