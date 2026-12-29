// Shared types, copy constants, host resolution, and terminal formatting for `qualitylayer question`.

import { isAutonomousBuildStage } from "../../core/flow.ts"
import { readGate } from "../../core/gate/gate.ts"
import { personNeeds, readNeeds } from "../../core/need/need.ts"
import { exitQuestion, readVerifyExit } from "../../core/next/verify-exit.ts"
import { projectRuntimeDir, resolveBoundRepo, resolveRepo } from "../../core/paths.ts"
import { type ChatQuestions, chatQuestions } from "../../core/task/chat-questions.ts"
import { type Question, reviewedTask } from "../../core/task/question.ts"
import { homeQuestionDir } from "../../core/task/question-app.ts"
import { parsePoints, pointsProblem } from "../../core/task/question-batch.ts"
import type { VerifyMode } from "../../core/task/stages.ts"
import { registerProject, type Task } from "../../core/task/store.ts"
import { readVerifyMode } from "../../core/task/verify-mode.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { cockpitUrl, ensureCockpit } from "../../server/lock.ts"
import { appLinkOpensHere } from "../../server/machines/served.ts"
import { taskCockpitUrl } from "./cockpit.ts"
import { requireTask } from "./shared.ts"

/** The two forms of a question: the words, and the JSON for one that needs a picture or evidence. */
export const questionUsage = () =>
  'usage: qualitylayer question ask "<question>" "<choice you recommend>" "<another>" [--and "<next question>" "<choice>" "<choice>"]… · question ask \'<json>\' · question ask --batch --file <json file, - for stdin> · question answered "<their words>" [--id <question-id>] · question poll [--batch <id>] [--wait] · question reply <id> --text "<what you did>" · question progress "<line>" · question cancel (--id <question-id> | --batch <id>). The JSON form takes {"id", "question", "choices": [{"label", "detail", "facts": [at most 3 of 200 characters], "diagram": "<mermaid>", "evidence": [{"label", "href"}], "artifact": "artifacts/<name>.html"}], "recommended", "multi", "why"}; a batch is {"id", "questions": [each with "id", "points": []]}.'

/** What `question ask` says in Implement and Verify's checks: the App holds the question and the build goes on. */
export const BUILD_ASKED =
  "The App shows the question. Go on with everything that does not depend on it and never end your turn on it: the answer comes with a later QualityLayer reply (`answered_meanwhile`), or with `qualitylayer question poll`."

/** The same question sent a second time in the build: it is open already, one card, asked once. */
export const BUILD_ALREADY_ASKED =
  "This question is open in the App already; nothing was asked again. Go on with everything that does not depend on it, then end your turn: the answer comes with a later QualityLayer reply."

/** The gate a single question's JSON names (a review question), or undefined. */
export type Review = { gate: string; gateId?: string }

/** A task, or the App's home page of this repository (no slug). */
export type Host = Pick<Task, "runtimeDir" | "stage" | "repoId"> & {
  /** Verify's mode while the task is in Verify: whether the person or the agents have it. */
  verifyMode?: VerifyMode | null
  answers?: Task["answers"]
  approvals?: Task["approvals"]
  slug?: string
  dir?: string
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
    ? `Ask with ${form.tool}, each call of \`chat_questions\` as given. Closed without a pick is no answer: print the question with its choices numbered and end your turn. An answer in their own words: ${words}.`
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

export function closedQuestionMessage(id: string | undefined): string {
  const closed = id
    ? "that question id is not open; nothing changed"
    : "no question is open; nothing changed"
  return `${closed}. Run qualitylayer question poll for batch receipts. For a single question, repeat the same qualitylayer question ask to read its saved answer.`
}

export async function terminalQuestions(ctx: Ctx, questions: Question[], how: ChatAsk = "waits") {
  const form = await chatQuestions(ctx, questions)
  return { then_do: chatThenDo(form, how), chat_questions: form }
}

/**
 * Whether `question ask` waits for the answer. In Plan it does, and in Verify once it turns to the
 * person or nothing is left without them. In Implement and Verify's checks no question holds the build.
 */
export const askWaits = (task: Pick<Host, "stage" | "verifyMode">) =>
  task.verifyMode === "asked" || !isAutonomousBuildStage(task.stage, task.verifyMode ?? undefined)

export function chatAsk(task: Host, questions: readonly unknown[], again = false): ChatAsk {
  if (askWaits(task) || questions.length === 0) return "waits"
  return again ? "build-again" : "build"
}

/** The App's home page, starting the server when autostart allows it. Never fails the command. */
async function homeUrl(ctx: Ctx): Promise<string | undefined> {
  try {
    const lock = await ensureCockpit(ctx, { explicit: false })
    return lock !== null && appLinkOpensHere(ctx.home) ? cockpitUrl(lock) : undefined
  } catch {
    return undefined
  }
}

export const questionUrl = (ctx: Ctx, task: Host) =>
  task.slug !== undefined ? taskCockpitUrl(ctx, task.slug) : homeUrl(ctx)

/**
 * The question a Verify exit asks is QualityLayer's own: its words and choices are what the exit
 * built, so an agent cannot reword the person's options.
 */
export async function asExitQuestion(ctx: Ctx, task: Host, input: unknown): Promise<unknown> {
  const given = input as { id?: unknown } | null
  if (typeof given?.id !== "string" || task.slug === undefined) return input
  const exit = await readVerifyExit(ctx, task)
  return exit?.id === given.id ? exitQuestion(exit, personNeeds(await readNeeds(ctx, task))) : input
}

const hostFor = async (ctx: Ctx, task: Task): Promise<Host & Task> => ({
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

/**
 * Where the question is asked: on the task's page, or on the App's home page when there is no task
 * selected or the question is about no task of this repository (`--home`, an ask to answer).
 */
export async function hostOf(ctx: Ctx, home: boolean, review?: Review): Promise<Result<Host>> {
  if (!home) {
    const task = await requireTask(ctx)
    if (review !== undefined && (task.ok || task.error.code === "no_task"))
      return reviewHost(ctx, review, task.ok ? task.data : null)
    if (task.ok) return ok(await hostFor(ctx, task.data))
    if (task.error.code !== "no_task") return task
  }
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  await registerProject(ctx, repo.data)
  return ok({
    runtimeDir: homeQuestionDir(projectRuntimeDir(ctx, repo.data.id)),
    stage: "plan",
    repoId: repo.data.id,
  })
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
  if (task.dir === undefined)
    return err({ code: "bad_args", message: "points belong to a task's Done means: name a task" })
  const problem = await pointsProblem(ctx, { dir: task.dir }, points.data)
  return problem ? err({ code: "bad_args", message: problem }) : points
}

export const withDir = (task: Host): Host & { dir: string } => ({ ...task, dir: task.dir ?? "" })

export async function decidedGateForPoll(
  ctx: Ctx,
  task: Host,
  taken: Record<string, unknown>,
): Promise<{ target: string; decision: string } | null> {
  const lists = [taken.answered_meanwhile, taken.receipts]
  if (lists.some((list) => Array.isArray(list) && list.length > 0)) return null
  const gate = await readGate(ctx, task)
  return gate && !gate.settled && gate.decision !== "pending"
    ? { target: gate.target, decision: gate.decision }
    : null
}
