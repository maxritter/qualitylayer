// What needs the person while the Plan waits: open questions lock its approval, so they come first,
// and the approval comes once they are answered.
import { expect, test } from "bun:test"
import {
  type AttentionTaskInput,
  resolveTaskAttention,
} from "../../src/core/interaction-shell/attention.ts"

const task = (extra: Record<string, unknown>) =>
  ({
    slug: "demo",
    stage: "plan",
    archived: false,
    helpers: [],
    action: "review",
    gate: { target: "01-plan.md", decision: "pending", opened: 1 },
    session: null,
    live: null,
    factoryRun: {
      runId: "run-1",
      status: "waiting-human",
      executingAttemptId: "att-1",
      attempts: [
        {
          attemptId: "att-1",
          stageId: "plan",
          stageLabel: "Plan",
          gates: [{ gateId: "g1", kind: "approve", state: "pending" }],
        },
      ],
      pinnedSpec: { blueprint: { stages: { plan: { id: "plan", surface: "plan", gates: [] } } } },
    },
    ...extra,
  }) as unknown as AttentionTaskInput

test("an open question comes before the Plan's approval, which it locks", () => {
  const asked = resolveTaskAttention(task({ question: { id: "q1", question: "Which?" } }), 5000)
  expect(asked).toMatchObject({ kind: "questions", actionLabel: "Answer" })
  expect(resolveTaskAttention(task({ question: null }), 5000)?.kind).toBe("plan-approval")
})

test("the approval's own question is the approval, not something before it", () => {
  const question = { id: "approve", question: "Approve the Plan?", gate: "01-plan.md" }
  expect(resolveTaskAttention(task({ question }), 5000)?.kind).toBe("plan-approval")
  const item = { ...question, item: "plan:decision:1" }
  expect(resolveTaskAttention(task({ question: item }), 5000)?.kind).toBe("questions")
})

/** The run at one stage's pending gate. */
const at = (stage: Record<string, unknown>, gate: { gateId: string; kind: string }) => ({
  runId: "run-1",
  status: "waiting-human",
  executingAttemptId: "att-1",
  attempts: [
    {
      attemptId: "att-1",
      stageId: stage.id,
      stageLabel: "Stage",
      gates: [{ ...gate, state: "pending" }],
    },
  ],
  pinnedSpec: { blueprint: { stages: { [stage.id as string]: stage } } },
})

test("Verify's approval asks for the change's diff, a factory's own stage for its page", () => {
  const verify = { id: "verify", surface: "verify", gates: { final: { final: true } } }
  const review = resolveTaskAttention(
    task({ stage: "verify", factoryRun: at(verify, { gateId: "final", kind: "approve" }) }),
    5000,
  )
  expect(review).toMatchObject({
    actionLabel: "Review changes",
    target: { surface: "change-review" },
  })
  const own = { id: "reproduce", surface: "stage", gates: { "check-in": {} } }
  const stage = resolveTaskAttention(
    task({ stage: "implement", factoryRun: at(own, { gateId: "check-in", kind: "approve" }) }),
    5000,
  )
  expect(stage).toMatchObject({
    actionLabel: "Review Stage",
    target: { surface: "factory-stage", stageId: "reproduce" },
  })
})
