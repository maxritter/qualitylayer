import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { withoutRecommendationMarker } from "../../interaction/question-recommendations.ts"
import type { NativeAgent } from "../agents/ids.ts"
import { byCode } from "../code-order.ts"
import { resolveRepo } from "../paths.ts"
import { keyOf } from "./binding.ts"
import { observedTarget } from "./bound-target.ts"
import { formattedQuestions, offeredLabels } from "./chat-questions-format.ts"
import { choiceDescription } from "./choice-description.ts"
import type { Question } from "./question.ts"
import type { SessionAnswer, SessionProof } from "./session-proof-types.ts"
import { inAgent } from "./sides.ts"
import { loadTask, type Task } from "./store.ts"

export { PLAN_APPROVAL_QUESTION_ID } from "./chat-questions-format.ts"

export type ChatQuestions = {
  agent: NativeAgent | "other"
  /** The agent's own question tool that takes each call as its input. */
  tool?: string
  calls: unknown[]
  ids: string[][]
}

export const TERMINAL_YOUR_TURN = "🔔 Your turn: answer in your agent's chat."

async function fallbackTerminalTask(ctx: Ctx, session: string): Promise<Task | null> {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return null
  try {
    const binding = JSON.parse(
      await ctx.fs.readFile(
        join(ctx.home, "projects", repo.data.id, "sessions", `${keyOf(session)}.json`),
      ),
    )
    if (binding.source !== "workflow" || typeof binding.slug !== "string") return null
    const task = await loadTask(ctx, repo.data, binding.slug)
    // Bound when either side is asked in the agent; each recorder checks its own side.
    return task && inAgent(task) ? task : null
  } catch {
    return null
  }
}

export async function terminalTaskFor(ctx: Ctx, session: string): Promise<Task | null> {
  if (!session) return null
  const target = await observedTarget(ctx, keyOf(session))
  if (target.kind === "blocked") return null
  if (target.kind === "bound") {
    const task = await loadTask(ctx, target.repo, target.slug)
    return task && inAgent(task) ? task : null
  }
  return fallbackTerminalTask(ctx, session)
}

const plainWords = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .join(" ")

export async function matchesChatQuestion(
  ctx: Ctx,
  q: Question,
  text: string,
  agent: string,
): Promise<boolean> {
  const asked = plainWords(text)
  // An agent often leaves out the hint under the question, or a mark in it.
  const same = (value: string) => {
    const [first = ""] = value.trim().split("\n")
    return asked.startsWith(plainWords(first)) && plainWords(value).startsWith(asked)
  }
  if (same(q.question)) return true
  const matches = (adapted: ChatQuestions) =>
    adapted.calls.some(
      (call) =>
        typeof call === "object" &&
        call !== null &&
        ((call as { questions?: { question: string }[] }).questions ?? []).some((entry) =>
          same(entry.question),
        ),
    )
  if (matches(await chatQuestions(ctx, [q], { agent }))) return true
  return matches(await formattedQuestions(ctx, [q], { agent }, "v7"))
}

type Taken = { label: string; description: string } | undefined

const takenIn = (input: unknown, question: string): Taken =>
  (input as { questions: { question: string; options: Taken[] }[] }).questions.find(
    (entry) => entry.question === question,
  )?.options[0]

const tookOwnChoice = (q: Question, taken: Taken): boolean =>
  taken !== undefined &&
  q.choices.some(
    (choice) =>
      withoutRecommendationMarker(choice.label) === withoutRecommendationMarker(taken.label) &&
      plainWords(choiceDescription(q, choice, "current")) === plainWords(taken.description),
  )

/** Answers beside the choices proper, which QualityLayer offers where the agent's dialog has room. */
const ESCAPES = new Set(["Tell me more", "Not sure"])

/**
 * Whether the dialog offered QualityLayer's own choices for this question, all of them, with their labels
 * and no others: only then does a click decide an approval. Beside other questions the escapes may differ.
 * Of a client that keeps only the choice taken, that one is QualityLayer's own, with the words under it:
 * they say which review it approves.
 */
export function offersOwnChoices(
  q: Question,
  { agent, answers, by, onlyTaken, input }: SessionProof,
  { offered = [], question }: SessionAnswer,
): boolean {
  if (by === "nobody") return false
  if (onlyTaken) return tookOwnChoice(q, takenIn(input, question))
  const read = (labels: readonly string[]) =>
    labels
      .map(withoutRecommendationMarker)
      .filter((label) => answers.length === 1 || !ESCAPES.has(label))
      .sort(byCode)
      .join("\n")
  return (["current", "v7"] as const).some(
    (format) => read(offeredLabels(q, agent, format)) === read(offered),
  )
}

/**
 * Whether the person, by the client's own record, answered a dialog of this one question in the agent's
 * own wording: QualityLayer's choices say which approval it is, and the label they clicked decides.
 */
export function rewordedApproval(q: Question, proof: SessionProof, answer: SessionAnswer): boolean {
  const questions = (proof.input as { questions?: unknown } | null)?.questions
  const alone = Array.isArray(questions) && questions.length === 1
  return (
    alone && proof.by === "person" && q.item === undefined && offersOwnChoices(q, proof, answer)
  )
}

/** Ready native inputs, or a numbered turn when the current agent has no available picker. */
export async function chatQuestions(
  ctx: Ctx,
  questions: readonly Question[],
  options: { agent?: string; nativeAvailable?: boolean } = {},
): Promise<ChatQuestions> {
  return formattedQuestions(ctx, questions, options, "current")
}
