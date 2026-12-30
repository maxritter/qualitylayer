import type { Ctx } from "../../ctx.ts"
import { appLinkOpensHere } from "../../server/machines/served.ts"
import { taskLink } from "../automations/payload.ts"
import { clockSecond } from "../clock-time.ts"
import { describePictured } from "../ship/pr-body.ts"
import { pictureLink } from "../ship/pr-pictures.ts"
import { readPullRequestRecord } from "../ship/pr-record.ts"
import { pullRequestPossible } from "../ship/pull-request.ts"
import { pushTarget } from "../ship/push-target.ts"
import {
  type ChatQuestions,
  chatQuestions,
  PLAN_APPROVAL_QUESTION_ID,
  TERMINAL_YOUR_TURN,
} from "../task/chat-questions.ts"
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

export const APPROVE = "Approve"
export const REQUEST_CHANGES = "Request changes"
export const CONFIRMED = "Confirmed"
export const NOT_YET = "Not yet"

/** What of the result page's screenshots the pull request sends along, for the choice that opens it. */
async function screenshotsToo(ctx: Ctx, task: Task): Promise<string> {
  if (pictureLink(await pushTarget(ctx, task.repoRoot)) === null) return ""
  const count = (await describePictured(ctx, task))?.pictures.length ?? 0
  if (count === 0) return ""
  return ` with its ${count === 1 ? "screenshot" : `${count} screenshots`}, on a branch of their own`
}

/** Where the Plan is shown with its pictures; nothing on a machine whose address opens nothing here. */
const planPage = async (ctx: Ctx, task: Task): Promise<string> =>
  appLinkOpensHere(ctx.home)
    ? ` The Plan with its pictures: ${await taskLink(ctx, `${task.repoId}~${task.slug}`)}`
    : ""

/** The approval question of the gate, for a person who approves in the agent. */
export async function chatReview(ctx: Ctx, task: Task, target: string): Promise<ChatQuestion[]> {
  const open = await readGate(ctx, task)
  const gateId = open?.id ?? String(open?.opened ?? "")
  // Under each approval stands which review it is for: a dialog that stood before it names another.
  const since = clockSecond(open?.opened ?? 0)
  if (approvesInAgent(task) && target === PLAN_TARGET) {
    return [
      {
        id: PLAN_APPROVAL_QUESTION_ID,
        gate: target,
        gateId,
        points: [],
        question: "Approve the Plan?",
        lead: `${task.title}. Nothing is built yet.${await planPage(ctx, task)}`,
        choices: [
          { label: "Approve Plan", detail: `Clears the Plan of ${since} for building.` },
          { label: "Give feedback", detail: "Say what should change first." },
          { label: "Show the Plan", detail: "Print the Plan here." },
        ],
      },
    ]
  }
  if (target !== FINAL) return []
  const places = open?.pushTo?.to ?? []
  const prChoice =
    places.length > 0 &&
    (await readPullRequestRecord(ctx, task))?.state !== "open" &&
    (await pullRequestPossible(ctx, task))
      ? [
          {
            label: APPROVE_PULL_REQUEST,
            detail: `Pushes ${task.branch ?? "the branch"} to ${places.join(" and ")} and opens the pull request${await screenshotsToo(ctx, task)}, as reviewed at ${since}`,
          },
        ]
      : []
  return [
    {
      id: "review-approve-checked",
      gate: target,
      gateId,
      points: [],
      question: "Approve the change?",
      lead: `${task.title}. Approval accepts the reviewed change.`,
      choices: [
        { label: APPROVE, detail: `The change as reviewed at ${since}. Nothing is pushed` },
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
