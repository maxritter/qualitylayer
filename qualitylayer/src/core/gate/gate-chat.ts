import type { Ctx } from "../../ctx.ts"
import { confirmQuestionOf } from "../confirm-ask.ts"
import { flattenItems, openCount, targetOf } from "../items.ts"
import { describePictured } from "../ship/pr-body.ts"
import { pictureLink } from "../ship/pr-pictures.ts"
import { pullRequestPossible } from "../ship/pull-request.ts"
import { pushTarget } from "../ship/push-target.ts"
import {
  type ChatQuestions,
  chatQuestions,
  PLAN_APPROVAL_QUESTION_ID,
  TERMINAL_YOUR_TURN,
} from "../task/chat-questions.ts"
import { taskItems } from "../task/items.ts"
import type { Question } from "../task/question.ts"
import { approvesInAgent } from "../task/sides.ts"
import type { Task } from "../task/store.ts"
import {
  APPROVE_PULL_REQUEST,
  type ChatQuestion,
  FINAL,
  type GateFile,
  PLAN_TARGET,
  readGate,
} from "./gate-types.ts"

export const AGREE = "Agree"
export const CHANGE = "Change"
/** A Your call's two options, labelled as the App's card labels them. */
export const CALL_LETTERS = ["A", "B"] as const
export const APPROVE = "Approve"
export const REQUEST_CHANGES = "Request changes"
export const CONFIRMED = "Confirmed"
export const NOT_YET = "Not yet"

/**
 * What a point only the person can confirm asks in the chat: one short question in the second
 * person, the judge's own or built from the line it wrote (or the Plan's). The point's title alone
 * ("A session on Fable 5.1 is priced like the other Claude models") left a person asking what the
 * question was; the judge's paragraph about it is the lead, never the question.
 */
function confirmQuestion(item: { kind: string; what: string; ask?: string }): string | null {
  return item.kind !== "confirm" ? null : confirmQuestionOf(item.ask ?? "", item.what)
}

/** The lead under a chat question: its context, without the words the question already says. */
function leadOf(item: { why?: string; ask?: string }): string {
  const why = item.why ?? ""
  const said = (item.ask ?? "").trim()
  return said !== "" && why.startsWith(said) ? why.slice(said.length).trim() : why
}

function choicesForItem(item: {
  kind: string
  call?: { options: readonly string[] }
}): ChatQuestion["choices"] {
  if (item.kind === "confirm") return [{ label: CONFIRMED }, { label: NOT_YET }]
  if (item.call !== undefined) {
    // A Your call offers its own options; the pick records the letter, as the App's card does.
    return item.call.options.map((option, index) => ({
      label: `${CALL_LETTERS[index]}: ${option}`,
    }))
  }
  return [{ label: AGREE }, { label: CHANGE, words: true as const }]
}

/** What of the result page's screenshots the pull request sends along, for the choice that opens it. */
async function screenshotsToo(ctx: Ctx, task: Task): Promise<string> {
  if (pictureLink(await pushTarget(ctx, task.repoRoot)) === null) return ""
  const count = (await describePictured(ctx, task))?.pictures.length ?? 0
  if (count === 0) return ""
  return ` with its ${count === 1 ? "screenshot" : `${count} screenshots`}, on a branch of their own`
}

/**
 * One question per engineering decision still open on the gate and per point only the person can
 * confirm, then the approval question.
 */
export async function chatReview(ctx: Ctx, task: Task, target: string): Promise<ChatQuestion[]> {
  const open = await readGate(ctx, task)
  const gateId = open?.id ?? String(open?.opened ?? "")
  const items =
    target === FINAL
      ? []
      : flattenItems(await taskItems(ctx, task, open)).filter(
          (item) =>
            (item.kind === "decision" || item.kind === "confirm") &&
            targetOf(item.step) === target &&
            openCount([item]) > 0,
        )
  const asked: ChatQuestion[] = items.map((item) => ({
    id: `review-${item.id}`.replace(/[^a-zA-Z0-9_-]/g, "-"),
    gate: target,
    gateId,
    points: [],
    item: item.id,
    question: confirmQuestion(item) ?? item.what,
    ...(item.why !== undefined && leadOf(item) !== "" ? { lead: leadOf(item) } : {}),
    choices: choicesForItem(item),
  }))
  // In the agent, the Plan's open Your calls come first: approval waits for their answers.
  if (approvesInAgent(task) && target === PLAN_TARGET) {
    return [
      ...asked,
      {
        id: PLAN_APPROVAL_QUESTION_ID,
        gate: target,
        gateId,
        points: [],
        question: "Approve the Plan?",
        choices: [
          { label: "Approve Plan", detail: "Clears this revision for building." },
          { label: "Give feedback", detail: "Say what should change first." },
          { label: "Show the Plan", detail: "Print the Plan here." },
        ],
      },
    ]
  }
  if (target !== FINAL) return asked
  const places = open?.pushTo?.to ?? []
  const prChoice =
    places.length > 0 && (await pullRequestPossible(ctx, task))
      ? [
          {
            label: APPROVE_PULL_REQUEST,
            detail: `Pushes ${task.branch ?? "the branch"} to ${places.join(" and ")} and opens the pull request${await screenshotsToo(ctx, task)}`,
          },
        ]
      : []
  return [
    ...asked,
    {
      id: "review-approve-checked",
      gate: target,
      gateId,
      points: [],
      question: "Approve the change?",
      lead: "Approval accepts the reviewed change.",
      choices: [
        { label: APPROVE, detail: "Nothing is pushed" },
        ...prChoice,
        { label: REQUEST_CHANGES, words: true as const },
      ],
    },
  ]
}

/** Adapt `chat_review` entries into Question records bound to the open gate. */
export function chatReviewQuestions(gate: GateFile, entries: readonly ChatQuestion[]): Question[] {
  return entries.map((entry) => ({
    id: entry.id,
    question: entry.question,
    choices: entry.choices.map((choice) => ({
      label: choice.label,
      ...(choice.detail !== undefined ? { detail: choice.detail } : {}),
    })),
    recommended: 0,
    why: entry.lead ?? "",
    points: entry.points,
    gate: entry.gate,
    gateId: entry.gateId,
    ...(entry.item !== undefined ? { item: entry.item } : {}),
    number: 0,
    asked: gate.opened,
    ...(gate.session ? { session: gate.session } : {}),
  }))
}

/** Ready native picker calls for `chat_review` when the person approves in the agent's chat. */
export async function chatReviewPickerCalls(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  entries: readonly ChatQuestion[],
): Promise<{ chat_questions?: ChatQuestions }> {
  if (!approvesInAgent(task) || entries.length === 0) return {}
  return { chat_questions: await chatQuestions(ctx, chatReviewQuestions(gate, entries)) }
}

/** The final review's questions for the agent's chat, when the task's approvals happen there. */
export async function finalChatReview(
  ctx: Ctx,
  task: Task,
): Promise<{
  your_turn: string
  chat_review: ChatQuestion[]
  chat_questions?: ChatQuestions
} | null> {
  if (!approvesInAgent(task)) return null
  const review = await chatReview(ctx, task, FINAL)
  const gate = await readGate(ctx, task)
  const picker = gate ? await chatReviewPickerCalls(ctx, task, gate, review) : {}
  return { your_turn: TERMINAL_YOUR_TURN, chat_review: review, ...picker }
}
