import type { Item } from "../../core/items.ts"
import type { AnsweredQuestion, Question } from "../../core/task/question.ts"
import type { DeliveryReceipt, QuestionBatch, TurnSnapshot } from "../../interaction/contracts.ts"
import { publishTurn, storedTurn } from "./projection.ts"

type TurnAckReply = {
  answer?: AnsweredQuestion
  more?: Question
  item?: Item
  receipt?: DeliveryReceipt | null
  batch?: QuestionBatch
}

function replaceItemInTree(items: Item[], replacement: Item): Item[] {
  return items.map((item) =>
    item.id === replacement.id
      ? replacement
      : {
          ...item,
          ...(item.children ? { children: replaceItemInTree(item.children, replacement) } : {}),
        },
  )
}

function nextQuestions(base: Question[], reply: TurnAckReply): Question[] {
  if (reply.batch) return reply.batch.questions
  if (reply.answer) return base.filter((q) => q.id !== reply.answer?.id)
  const { more } = reply
  if (more)
    return base.some((q) => q.id === more.id)
      ? base.map((q) => (q.id === more.id ? more : q))
      : [...base, more].sort((a, b) => a.number - b.number)
  return base
}

/** The answers that stand, the answered questions going back shows, and the answers taken back. */
function nextAnswers(base: TurnSnapshot, questions: Question[], reply: TurnAckReply) {
  const { answer } = reply
  const { answered, changeable = [], withdrawn = [] } = base
  if (answer) {
    const asked = [...base.questions, ...changeable]
      .filter((q) => q.id === answer.id)
      .slice(0, 1)
      .map(({ more: _more, ...q }) => q)
    return {
      answered: [...answered.filter((a) => a.id !== answer.id), answer],
      changeable: [...changeable.filter((q) => q.id !== answer.id), ...asked],
      withdrawn: withdrawn.filter((a) => a.id !== answer.id),
    }
  }
  if (!reply.batch && !reply.more) return { answered }
  const open = new Set(questions.map((q) => q.id))
  const waitsAgain = (a: AnsweredQuestion) => a.id !== undefined && open.has(a.id)
  return {
    answered: answered.filter((a) => !waitsAgain(a)),
    changeable: changeable.filter((q) => !open.has(q.id)),
    withdrawn: [...withdrawn, ...answered.filter(waitsAgain)],
  }
}

// A write's canonical response is proof of saving even when the next read loses its connection.
export function acknowledgeTurn(id: string, result: unknown) {
  const base = storedTurn(id)
  if (!base || !result || typeof result !== "object") return
  const reply = result as TurnAckReply
  const questions = nextQuestions(base.questions, reply)
  publishTurn(id, {
    ...base,
    batch: reply.batch ?? (base.batch ? { ...base.batch, questions } : null),
    questions,
    ...nextAnswers(base, questions, reply),
    items: reply.item ? replaceItemInTree(base.items, reply.item) : base.items,
    receipts: reply.receipt
      ? [...base.receipts.filter((r) => r.id !== reply.receipt?.id), reply.receipt]
      : base.receipts,
  })
}
