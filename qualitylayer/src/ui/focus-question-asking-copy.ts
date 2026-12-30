import { FLOW_STEPS } from "../core/flow.ts"
import type { useAskingState } from "./focus-question-asking-state.ts"
import {
  type Asked,
  aheadWords,
  type FocusQuestionProps,
  type Phase,
  reviewCount,
  settlesWords,
} from "./focus-question-model.ts"
import { fileOf, viewedStep } from "./model.ts"

function whoStatusLine(phase: Phase, who: string, meanwhile: string): string {
  if (phase.kind === "looking") return `${who} is looking into it`
  if (phase.kind === "interrupted") return "Interrupted"
  if (phase.kind === "ended") return `${who} stopped waiting`
  return meanwhile
}

function composerCopy(question: Asked, review: boolean, hasError: boolean) {
  const wordsChoice = question.choices.find((c) => c.words === true)
  const approval = review && question.item === undefined
  const placeholder =
    wordsChoice === undefined
      ? "Or write your own answer…"
      : approval
        ? question.gate === "final"
          ? "What should change before it ships?"
          : "What should change before the build?"
        : "What should change? Typing here makes it a change"
  const sendWord = hasError
    ? "Try again"
    : wordsChoice === undefined || approval
      ? "Send"
      : "Send change"
  return { approval, placeholder, sendWord }
}

export function deriveAskingCopy(
  props: FocusQuestionProps & { question: Asked },
  s: ReturnType<typeof useAskingState>,
) {
  const { task, question, doc } = props
  const about = question.about
  const settles = settlesWords(task, about, question.item)
  const where = about?.doc ?? doc
  const pageStep = ["checkpoint", "implement", "verify"].includes(where) ? viewedStep(where) : null
  const docWord =
    where === fileOf(task, "plan")
      ? "the Plan"
      : (FLOW_STEPS.find((step) => step.id === pageStep)?.label ?? where)
  const counted =
    s.batch !== null
      ? ""
      : s.review
        ? reviewCount(task, question)
        : [`question ${question.number}`, aheadWords(question)].filter((w) => w !== "").join(" · ")
  const settlesWord = s.review
    ? `In ${docWord}`
    : s.grade >= 2
      ? `Changes in ${docWord}`
      : "Settles"
  const { approval, placeholder, sendWord } = composerCopy(
    question,
    s.review,
    Boolean(s.draft.error),
  )
  const decided = approval
    ? (task.answeredQuestions ?? []).filter(
        (a) => a.gate === question.gate && a.at >= (task.gate?.opened ?? 0),
      )
    : []
  const changes = decided.filter((a) => a.choice !== "Agree" && a.choice !== "Confirmed").length
  const lastInBatch =
    s.batch === null
      ? undefined
      : (task.answeredQuestions ?? [])
          .filter((a) => a.id !== undefined && s.batch?.members.some((m) => m.id === a.id))
          .at(-1)
  return {
    settles,
    settlesWord,
    counted,
    placeholder,
    sendWord,
    decided,
    changes,
    lastInBatch,
    whoLine: whoStatusLine(s.phase, s.who, s.meanwhile),
  }
}
