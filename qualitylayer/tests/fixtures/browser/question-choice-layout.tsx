import { createElement, useState } from "react"
import { createRoot } from "react-dom/client"
import type { Question } from "../../../src/core/task/question.ts"
import type { TurnSnapshot } from "../../../src/interaction/contracts.ts"
import { ChangeCard, FocusQuestion } from "../../../src/ui/FocusQuestion.tsx"
import { QuestionBatch } from "../../../src/ui/turn/QuestionBatch.tsx"
import { detail } from "../../helpers/uiFixtures.ts"

export type LayoutCase = {
  surface: "batch" | "focus" | "change"
  width: number
  count: number
  grade: 1 | 2 | 3
  multi: boolean
  disabled?: boolean
  /** Grade 3 choices carry a diagram and evidence (the Mermaid script is loaded for them). */
  diagrams?: boolean
}
const labels = [
  "Plain words in the request",
  "A default in Settings",
  "Automatic when there is no screen",
  "A choice on New task and Implement",
  "Keep the current project and workflow context in every agent session",
  "Ask before switching the project or restarting the existing conversation",
]
const actions = {
  answer: async (answer: unknown, files?: File[]) => {
    fixtureWindow.sent = answer
    fixtureWindow.filesSent = files?.map((file) => file.name) ?? []
    if (fixtureWindow.rejectSend) throw new Error("Could not save your answer. Try again.")
    return true
  },
  cancel: async () => true,
  change: async (_number: number, answer: unknown) => {
    fixtureWindow.sent = answer
    return true
  },
}
const fixtureWindow = window as typeof window & {
  setLayoutCase: (next: LayoutCase) => void
  sent: unknown
  filesSent?: string[]
  rejectSend?: boolean
}
function Fixture() {
  const [value, setValue] = useState<LayoutCase>({
    surface: "batch",
    width: 560,
    count: 4,
    grade: 2,
    multi: true,
  })
  fixtureWindow.setLayoutCase = setValue
  const question: Question = {
    id: `${value.surface}-${value.count}-${value.grade}-${value.multi}-${value.disabled}`,
    number: 1,
    question: "How do people turn the mode on?",
    why: "Choose how the agent receives the request in this project.",
    asked: Date.now(),
    grade: value.grade,
    ...(value.multi ? { multi: true as const } : {}),
    choices: labels.slice(0, value.count).map((label) => ({
      label,
      facts: [
        "Works with the project already selected.",
        "Retains the current conversation and its context.",
      ],
      ...(value.grade === 3 && value.diagrams
        ? {
            diagram: "flowchart LR\n  A[Request] --> B[Project]\n  A --> C[Context]",
            evidence: [{ label: "Project settings" }],
          }
        : {}),
    })),
    recommended: 0,
    ...(value.multi
      ? { recommendedChoices: labels.slice(0, Math.min(value.count, 3)).map((_, index) => index) }
      : {}),
  }
  const turn: TurnSnapshot = {
    batch: {
      id: "layout",
      asked: Date.now(),
      agent: "claude-code",
      session: null,
      step: "plan",
      title: "Name, how it starts, and what the chat shows",
      questions: [question],
      links: [{ questionId: question.id, points: [1] }],
    },
    questions: [question],
    answered: [],
    links: [],
    items: [],
    agreements: [],
    receipts: [],
  }
  return (
    <main
      style={{ width: value.width, margin: 24 }}
      data-testid="layout-column"
      data-case={JSON.stringify(value)}
    >
      {value.surface === "batch" ? (
        <QuestionBatch
          key={question.id}
          turn={turn}
          theme="light"
          send={(answer, files) => {
            fixtureWindow.sent = answer
            fixtureWindow.filesSent = files?.map((file) => file.name) ?? []
            if (fixtureWindow.rejectSend) throw new Error("Could not save your answer. Try again.")
            return true
          }}
        />
      ) : value.surface === "change" ? (
        <ChangeCard
          key={question.id}
          last={{
            id: question.id,
            number: 1,
            question: question.question,
            choice: labels[0] ?? "",
            choices: labels.slice(0, value.count),
            at: Date.now(),
            via: "app",
          }}
          who="Claude Code"
          actions={actions}
          onDone={() => {}}
        />
      ) : (
        <FocusQuestion
          key={question.id}
          task={detail({
            question,
            questionWait: { id: question.id, pid: 1, waiting: true, at: Date.now() },
          })}
          focus={{ kind: "asking", question, answered: [] }}
          doc="01-plan.md"
          theme="light"
          onOpenDoc={() => {}}
          {...(value.disabled ? {} : { actions })}
        />
      )}
    </main>
  )
}
createRoot(document.getElementById("root") as HTMLElement).render(createElement(Fixture))
