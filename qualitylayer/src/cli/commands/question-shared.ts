// Shared types, copy constants, host resolution, and terminal formatting for `qualitylayer question`.

import { isAutonomousBuildStage } from "../../core/flow.ts"
import { readGate } from "../../core/gate/gate.ts"
import { resolveBoundRepo } from "../../core/paths.ts"
import { type ChatQuestions, chatQuestions } from "../../core/task/chat-questions.ts"
import { askWith } from "../../core/task/picker-tools.ts"
import { answeredQuestions, type Question, reviewedTask } from "../../core/task/question.ts"
import { parsePoints, pointsProblem } from "../../core/task/question-batch.ts"
import type { VerifyMode } from "../../core/task/stages.ts"
import type { Task } from "../../core/task/store.ts"
import { readVerifyMode } from "../../core/task/verify-mode.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { alreadyDecided } from "./gate-decided.ts"
import { requireTask } from "./shared.ts"

/** The two forms of a question: the words, and the JSON for one that needs a picture or evidence. */
export const questionUsage = () =>
  'usage: qualitylayer question ask "<question>" "<choice you recommend>" "<another>" [--and "<next question>" "<choice>" "<choice>"]… · question ask \'<json>\' · question ask --batch --file <json file, - for stdin> · question answered "<their words>" [--id <question-id>] [--choice <n>: the place they named] · question poll [--batch <id>] [--wait] · question reply <id> --text "<what you did>" · question progress "<line>" · question cancel (--id <question-id> | --batch <id>). The JSON form takes {"id", "question", "choices": [{"label", "detail", "facts": [at most 3 of 200 characters], "diagram": "<mermaid>", "evidence": [{"label", "href"}], "artifact": "artifacts/<name>.html"}], "recommended", "multi", "why"}; a batch is {"id", "questions": [each with "id", "points": []]}.'

/** What `question ask` says in Implement and Verify's checks: the App holds the question and the build goes on. */
export const BUILD_ASKED =
  "The App shows the question. Go on with everything that does not depend on it and never end your turn on it: the answer comes with a later QualityLayer reply (`answered_meanwhile`), or with `qualitylayer question poll`."

/** The same question sent a second time in the build: it is open already, one card, asked once. */
export const BUILD_ALREADY_ASKED =
  "This question is open in the App already; nothing was asked again. Go on with everything that does not depend on it, then end your turn: the answer comes with a later QualityLayer reply."

/** The gate a single question's JSON names (a review question), or undefined. */
export type Review = { gate: string; gateId?: string }

export type Host = Task & {
  /** Verify's mode while the task is in Verify: whether the person or the agents have it. */
  verifyMode?: VerifyMode | null
}

/** How a question asked in the agent's chat is handed over: the person is waited for, or the build goes on. */
export type ChatAsk = "waits" | "build" | "build-again"

const CHAT_BUILD: Record<ChatAsk, string> = {
  waits: "",
  build: "Go on with everything that does not depend on the answer. ",
  "build-again":
    "This question is open already. Go on with everything that does not depend on it; ask it only if you have not yet. ",
}

/** How the agent asks in its chat: the one way its client has. */
function chatThenDo(form: ChatQuestions, how: ChatAsk): string {
  const words = `\`qualitylayer question answered${form.ids.flat().length > 1 ? " --id <question-id>" : ""} "<their words>"\``
  const ask = form.tool
    ? `Ask with ${askWith(form.tool)}, each call of \`chat_questions\` as given. Closed without a pick is no answer: print the question with its choices numbered and end your turn. A pick is recorded by itself; only an answer in their own words: ${words}.`
    : `Print \`chat_questions.calls\`, end your turn, and record what they say: ${words}.`
  return `${CHAT_BUILD[how]}${ask} Never answer for them.`
}

export function parsedQuestionJson(raw: string): Result<unknown> {
  try {
    return ok(JSON.parse(raw.replace(/^\uFEFF/, "")) as unknown)
  } catch {
    return err({
      code: "bad_args",
      message: `the question is not valid JSON. ${questionUsage()}`,
    })
  }
}

/** A millisecond override from the environment (tests), or the default. */
export function msOf(ctx: Ctx, name: string, fallback: number | undefined): number | undefined {
  const value = Number(ctx.env.get(name))
  return Number.isFinite(value) && value > 0 ? value : fallback
}

export function reviewOf(raw: string): Review | undefined {
  try {
    const given = JSON.parse(raw.replace(/^\uFEFF/, "")) as {
      gate?: unknown
      gateId?: unknown
    } | null
    if (typeof given?.gate !== "string" || given.gate === "") return undefined
    return {
      gate: given.gate,
      ...(typeof given.gateId === "string" && given.gateId !== "" ? { gateId: given.gateId } : {}),
    }
  } catch {
    return undefined
  }
}

/** Nothing is open to answer: what was answered is said here, so nobody asks it again to read it. */
export async function closedQuestionMessage(ctx: Ctx, task: Host, id?: string): Promise<string> {
  const closed = `${id ? "that question id is not open" : "no question is open"}; nothing changed.`
  const answered = await answeredQuestions(ctx, task)
  const last = id ? answered.findLast((each) => each.id === id) : answered.at(-1)
  const said = [last?.choice, last?.note].filter(Boolean).join(" · ")
  return last
    ? `${closed} "${last.question}" is answered and saved: "${said}". Do not ask it again.`
    : `${closed} Run qualitylayer question poll for the answers of a batch.`
}

export async function terminalQuestions(ctx: Ctx, questions: Question[], how: ChatAsk = "waits") {
  const form = await chatQuestions(ctx, questions)
  return { then_do: chatThenDo(form, how), chat_questions: form }
}

/**
 * Whether `question ask` waits for the answer. In Plan it does, and in Verify once it turns to the
 * person. In Implement and Verify's checks no question holds the build.
 */
export const askWaits = (task: Pick<Host, "stage" | "verifyMode">) =>
  !isAutonomousBuildStage(task.stage, task.verifyMode ?? undefined)

export function chatAsk(task: Host, questions: readonly unknown[], again = false): ChatAsk {
  if (askWaits(task) || questions.length === 0) return "waits"
  return again ? "build-again" : "build"
}

const hostFor = async (ctx: Ctx, task: Task): Promise<Host> => ({
  ...task,
  verifyMode: await readVerifyMode(ctx, task),
})

async function reviewHost(ctx: Ctx, review: Review, current: Task | null): Promise<Result<Host>> {
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  const reviewed = await reviewedTask(ctx, repo.data, review, current)
  if (reviewed !== null) return ok(await hostFor(ctx, reviewed))
  return err({
    code: "no_task",
    message: `no task has the review "${review.gate}" open: a review question is asked on its task`,
  })
}

/** The task the question is asked on: the selected one, or the one whose review it names. */
export async function hostOf(ctx: Ctx, review?: Review): Promise<Result<Host>> {
  const task = await requireTask(ctx)
  if (review !== undefined && (task.ok || task.error.code === "no_task"))
    return reviewHost(ctx, review, task.ok ? task.data : null)
  return task.ok ? ok(await hostFor(ctx, task.data)) : task
}

/** `--points 1,3` checked against the task's Done means; null when the flag is not given. */
export async function pointsFlag(
  ctx: Ctx,
  task: Host,
  flag: string | true | undefined,
): Promise<Result<number[] | null>> {
  if (flag === undefined) return ok(null)
  const points = parsePoints(flag === true ? "" : flag)
  if (!points.ok) return points
  const problem = await pointsProblem(ctx, task, points.data)
  return problem ? err({ code: "bad_args", message: problem }) : points
}

/** The person's decision on the task's gate where nobody applied it yet, and what follows from it. */
export async function decidedGateForPoll(
  ctx: Ctx,
  task: Host,
): Promise<Record<string, unknown> | null> {
  const gate = await readGate(ctx, task)
  return gate && !gate.settled ? alreadyDecided(ctx, task, gate) : null
}
