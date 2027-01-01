// The demo's Tell me more and multi-select, for the question card. The demo runs no agent, so this
// plays one: a request is picked up after 1.5 s (with a progress line) and answered after 5 s, the
// way the App Model's `moreSend` plays it: "I don't get the question" republishes the question in
// plainer words (the earlier wording kept), "Explain the choices" and own words add what was found.
//
// Two knobs on the demo address, for the states a person cannot wait for:
//   `?more=late`    nobody picks the request up (the 20 s line)
//   `?multi=<id>`   that question takes several choices
// Both only matter on the demo.

import type { Question } from "../../../core/task/question.ts"
import type { TaskDetail } from "../../api.ts"
import { moreKind } from "../../turn/more-words.ts"
import type { Area } from "./area.ts"

export const DEMO_TAKEN_MS = 1_500
export const DEMO_ANSWERED_MS = 5_200

const knob = (name: string): string | null => {
  try {
    return new URLSearchParams(globalThis.location?.search ?? "").get(name)
  } catch {
    return null
  }
}

/** The questions of the demo's batches, in plainer words: the text, the reason and the choice labels. */
const PLAIN: Record<string, { question: string; why: string; choices: string[] }> = {
  r1: {
    question: "The bank went silent. How do we find out whether the customer has paid?",
    why: "Each payment gets a number of its own. The bank can look that number up and say whether the money moved, so we do not have to guess.",
    choices: [
      "Ask the bank about that number",
      "Wait until the bank writes to us",
      "Look at the bank's list in the evening",
    ],
  },
  r2: {
    question:
      "Our program stops in the middle of a payment. Where does the next one find its number?",
    why: "If the number is lost, the next try looks like a new payment and the customer pays twice.",
    choices: [
      "With the order, saved in the same moment",
      "In a fast store beside it",
      "Nowhere: it is only in the program's memory",
    ],
  },
  r3: {
    question: "Shall we test with what really happened in November?",
    why: "We know when the bank answered each of the 1.2 million payments, and when it did not. Playing that again shows whether anyone would still pay twice.",
    choices: ["Yes, all of November", "No, with invented payments", "Only the 412 that went wrong"],
  },
}

/** What each choice means, from its own facts. */
const explained = ({ choices }: Question): string =>
  choices.map(({ label, facts = [] }) => `- ${[label, ...facts].join(". ")}.`).join("\n")

/** Where the request is, for the pending timers: the same question, the same request, not cancelled. */
const stillAsked = (task: TaskDetail, id: string, at: number) =>
  task.question?.id === id &&
  task.question.more?.at === at &&
  task.question.more.cancelled === undefined

type MoreKind = ReturnType<typeof moreKind>

function applyTakenMore(task: TaskDetail, id: string, at: number, kind: MoreKind): boolean {
  const q = task.question
  if (q === null || q === undefined || !stillAsked(task, id, at) || q.more === undefined)
    return false
  task.question = {
    ...q,
    more: {
      ...q.more,
      taken: Date.now(),
      lines: [
        kind === "explain"
          ? "rereading research finding 1 for what each choice means"
          : "rereading research finding 1 for plainer words",
      ],
    },
  }
  return true
}

function buildPlainUpdate(q: Question) {
  const plain = PLAIN[q.id] ?? {
    question: `In other words: ${q.question}`,
    why: q.why ?? "",
    choices: [],
  }
  return {
    plain,
    patch: {
      question: plain.question,
      ...(plain.why !== "" ? { why: plain.why } : {}),
      choices: q.choices.map((c, i) => ({ ...c, label: plain.choices[i] ?? c.label })),
      earlier: [
        ...(q.earlier ?? []),
        {
          question: q.question,
          choices: q.choices.map((c) => ({ label: c.label })),
          at: Date.now(),
        },
      ],
    },
  }
}

function moreAnswerText(kind: MoreKind, request: string, q: Question): string {
  if (kind === "explain") return explained(q)
  if (kind === "ask") return `About “${request}”:\n\n${explained(q)}`
  return "The same question in plainer words. The choices mean what they meant before."
}

function applyAnsweredMore(
  task: TaskDetail,
  id: string,
  at: number,
  kind: MoreKind,
  request: string,
): boolean {
  const q = task.question
  if (q === null || q === undefined || !stillAsked(task, id, at)) return false
  const { more: _closed, ...rest } = q
  const plainUpdate = kind === "plain" ? buildPlainUpdate(q) : undefined
  task.question = {
    ...rest,
    ...(plainUpdate?.patch ?? {}),
    found: { asked: request, text: moreAnswerText(kind, request, q), evidence: [], at: Date.now() },
  }
  // The strip names the question by its wording.
  if (plainUpdate !== undefined && task.batch != null) {
    task.batch = {
      ...task.batch,
      members: task.batch.members.map((m) =>
        m.id === q.id ? { ...m, text: plainUpdate.plain.question } : m,
      ),
    }
  }
  return true
}

/**
 * The visitor pressed Tell me more: the question carries the request now, and an agent that is not
 * there is played by two timers.
 */
export function demoMore(task: TaskDetail, open: Question, request: string, onChange: () => void) {
  const at = Date.now()
  const asked: Question = { ...open, more: { request, at } }
  task.question = asked
  if (knob("more") !== "late") {
    const kind = moreKind(request)
    setTimeout(() => {
      if (applyTakenMore(task, open.id, at, kind)) onChange()
    }, DEMO_TAKEN_MS)
    setTimeout(() => {
      if (applyAnsweredMore(task, open.id, at, kind, request)) onChange()
    }, DEMO_ANSWERED_MS)
  }
  return asked
}

/** Cancel on a request: the card goes back to plain waiting. */
export function demoCancelMore(task: TaskDetail): void {
  const q = task.question
  if (q?.more !== undefined && q.more.cancelled === undefined)
    task.question = { ...q, more: { ...q.more, cancelled: Date.now() } }
}

/** `?multi=<id>`: that question, when it is the one open, takes several choices. */
export function demoMulti(task: TaskDetail): void {
  const id = knob("multi")
  if (id !== null && task.question?.id === id && task.question.multi !== true)
    task.question = { ...task.question, multi: true }
}

export const questionMore: Area = {
  patch: (task) => {
    demoMulti(task)
    return task
  },
}
