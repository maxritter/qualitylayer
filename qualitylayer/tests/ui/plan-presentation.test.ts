import { expect, test } from "bun:test"
import { approvalLockReason, stageTabs } from "../../src/ui/model.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const question = {
  id: "q1",
  number: 1,
  question: "Which behavior?",
  choices: [],
  recommended: 0,
  asked: 1,
}

test("Plan attention follows actual unanswered questions and clears after the batch answers", () => {
  const task = detail({ stage: "plan", gate: null, openItems: 99, question: null })
  expect(stageTabs(task).find((tab) => tab.step === "plan")?.tone).not.toBe("you")
  task.batch = {
    id: "b1",
    step: "plan",
    members: [{ id: "q1", number: 1, text: question.question, recommended: 0 }],
  }
  expect(stageTabs(task).find((tab) => tab.step === "plan")?.tone).toBe("you")
  task.batch.members[0] = { ...task.batch.members[0], answer: "The saved answer" } as never
  task.question = question
  expect(stageTabs(task).find((tab) => tab.step === "plan")?.tone).not.toBe("you")
  task.batch = null
  expect(stageTabs(task).find((tab) => tab.step === "plan")?.tone).toBe("you")
  task.answeredQuestions = [
    { id: question.id, number: 1, question: question.question, choice: "Saved", at: 2 },
  ]
  expect(stageTabs(task).find((tab) => tab.step === "plan")?.tone).not.toBe("you")
})

test("the current turn overrides a stale batch and a locked review is agent work", () => {
  const task = detail({
    stage: "plan",
    gate: null,
    batch: {
      id: "old",
      step: "plan",
      members: [{ id: "q1", number: 1, text: "Old", recommended: 0 }],
    },
  })
  const turn = {
    batch: null,
    questions: [],
    answered: [],
    links: [],
    items: [],
    agreements: [],
    receipts: [],
  }
  expect(stageTabs(task, 100, turn).find((tab) => tab.step === "plan")?.tone).not.toBe("you")
  const plan = detail({
    stage: "plan",
    gate: { ...pendingGate("01-plan.md"), locked: "Wait for review" },
    helpers: [
      {
        id: "review-plan",
        kind: "review",
        label: "Codex review",
        state: "running",
        at: 1,
        line: "Reading",
      },
    ],
  })
  expect(stageTabs(plan).find((tab) => tab.step === "plan")?.tone).toBe("live")
  expect(stageTabs(plan).map((tab) => tab.step)).toEqual(["plan", "implement", "verify"])
  expect(approvalLockReason(plan)).toBe("Codex is reviewing the Plan")
  const helper = plan.helpers[0]
  if (!helper) throw new Error("The fixture needs its reviewer")
  plan.helpers[0] = { ...helper, state: "done" }
  expect(approvalLockReason(plan)).toBe("Review findings need an update")
  plan.helpers[0] = { ...helper, state: "failed" }
  expect(approvalLockReason(plan)).toBe("Review needs attention")
  if (plan.gate) plan.gate.locked = null
  expect(approvalLockReason(plan)).toBeNull()
})
