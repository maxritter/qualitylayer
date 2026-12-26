// Shared types, copy constants, host resolution, and terminal formatting for `qualitylayer question`.

import { fillNames } from "../../core/docs/names.ts"
import { isAutonomousBuildStage } from "../../core/flow.ts"
import { readGate } from "../../core/gate/gate.ts"
import { exitQuestion, exitQuestionNow, readVerifyExit } from "../../core/next/verify-exit.ts"
import { projectRuntimeDir, resolveBoundRepo, resolveRepo } from "../../core/paths.ts"
import { chatQuestions, TERMINAL_YOUR_TURN } from "../../core/task/chat-questions.ts"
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

const USAGE_TEXT =
  'usage: qualitylayer question ask \'<json: {"id":"q7","question","choices":[{"label","kind","words":true,"facts":["at most 3"],"diagram":"mermaid, at most 4 KB","evidence":[{"label","href"}],"artifact":"artifacts/<name>.html, the screen this choice leads to"}],"artifact":"artifacts/<name>.html[#section], the screen the question is about","recommended","grade":1|2|3,"why":"one line, grade 1","ahead":"questions still to come","about":{"doc":"{plan_doc}","section":"Done means","quote":"the words asked about"} or {"item":"plan:decision:…"},"settles":["plan:asked:1"],"gate":"{plan_doc}","item":"plan:decision:1","found":{"text","evidence"}}>\' [--wait-seconds 1..510] · question ask --batch \'<json: {"id":"b1","title":"Scope and what done means","ahead":"Probably the only batch","questions":[…questions as above, "late":true for a Plan Your call, "finding":"a finding of agents/{plan_doc} › Findings" on grade 3]}>\' (or --batch --file <json file, - for stdin>) · question show \'<json>\' · question progress "<line>" · question answered "<what the person said in this chat>"' +
  " · Give each batch question 2 to 6 choices. Each choice allows up to 3 facts, each at most 200 characters. Use detail for a choice description. With multi:true, recommended accepts an array of zero-based indices or labels."

const OWNER_REQUESTS =
  " · Verify question ask may bind a single ownerRequest { kind: budget | evidence, need: T-number, since: current need opened or reopened timestamp, amountCents: positive USD cents for budget only }. Use a choice’s confirm label for a consequential non-gate decision."

/** The usage line with the task's file names. */
export const questionUsage = () =>
  `${fillNames(USAGE_TEXT)}${OWNER_REQUESTS} · answered "<person's answer>" [--id <question-id>] · cancel (--id <question-id> | --batch <batch-id>) [--home]`

/** Never answer for the person: said with every reply of `ask`. */
export const NEVER =
  "Never answer for the person, and never ask this question in your own chat or picker."
export const TERMINAL_NEVER =
  "Never answer for the person. Only their verified picker result or latest chat message counts."

/** What `question ask` says in Implement and Verify's checks: the App holds the question and the build goes on. */
export const BUILD_ASKED =
  "The App shows the question. Go on with everything that does not depend on the answer; do not wait for it and do not end your turn on it. The answer comes with a later reply: as answered_meanwhile in the reply of a later QualityLayer command, or sooner with `qualitylayer question poll`."

/** The same question sent a second time in the build: it is open already, one card, asked once. */
export const BUILD_ALREADY_ASKED =
  "This question is already open in the App and is asked once: nothing was asked again. Do not send it again. Go on with everything that does not depend on the answer; with nothing left that does not, end your turn. The answer comes with a later reply: as answered_meanwhile in the reply of a later QualityLayer command, or sooner with `qualitylayer question poll`."

/**
 * What `question ask` says in Implement and Verify's checks when the answers are given in the
 * agent's chat: the question is shown once and the build goes on. The build's guard lets exactly
 * these picker calls through (`buildRefuses` in hook.ts).
 */
export const BUILD_ASKED_IN_CHAT =
  "Go on with everything that does not depend on the answer. Then say your_turn and pass chat_questions.calls unchanged to the named picker once, or show the numbered choices when no picker tool is named. If you only see a summary, read the full question ask reply with --json. If the picker cannot open or closes without an answer, show chat_questions.fallback.calls as numbered choices once. When the person answers in this chat, record their words with qualitylayer question answered --id <question-id>. Never choose for the person."

/** The same question asked a second time in the build: it is open already, and asked once. */
export const BUILD_ALREADY_IN_CHAT =
  "This question is already open. Go on with everything that does not depend on the answer. If you have yet to show it, say your_turn and pass chat_questions.calls unchanged from the full reply to the named picker, or show the numbered choices when no picker tool is named. Use --json to read the full reply. When the person answers in this chat, record their words with qualitylayer question answered --id <question-id>. Never choose for the person."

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

const DEFAULT_CHAT_THEN_DO: Record<ChatAsk, string> = {
  waits:
    "Say your_turn, then ask each native picker call exactly as given. If the native picker is unavailable or closes with no answer (an empty result is never an answer), display chat_questions.fallback.calls as numbered choices. With numbered choices, end your turn and record the person's next answer with qualitylayer question answered --id <question-id>. Never choose for the person.",
  build: BUILD_ASKED_IN_CHAT,
  "build-again": BUILD_ALREADY_IN_CHAT,
}

export function parsedQuestionJson(raw: string): Result<unknown> {
  try {
    return ok(JSON.parse(raw.replace(/^\uFEFF/, "")) as unknown)
  } catch {
    return err({
      code: "bad_args",
      message: `the question is not valid JSON. For a batch file, use qualitylayer question ask --batch --file <path>. ${questionUsage()}`,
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

function appAnswerPickup(slug: string | undefined): string {
  const task = slug ? ` --task ${slug}` : ""
  return `If the person answered in the App, run \`qualitylayer question poll${task} --json\` and match the question ID in \`answered_meanwhile\`. Poll picks up all unread answers for the task once. Use the saved answer without asking for it again.`
}

function isStandaloneImplementQuestion(task: Host, id: string | undefined): boolean {
  return task.stage === "implement" && task.answers === "terminal" && !/^need-T\d+-/.test(id ?? "")
}

export function closedQuestionMessage(
  task: Host,
  id: string | undefined,
  batchMember: boolean,
): string {
  const closed = id
    ? "that question id is not open; nothing changed"
    : "no question is open; nothing changed"
  if (isStandaloneImplementQuestion(task, id) && !batchMember)
    return `${closed}. ${appAnswerPickup(task.slug)}`
  return `${closed}. Run qualitylayer question poll for batch receipts. For a single question, repeat the same qualitylayer question ask to read its saved answer.`
}

export function standaloneQuestionCopy(
  task: Host,
  question: Question,
  how: ChatAsk,
): Record<ChatAsk, string> {
  if (
    !isStandaloneImplementQuestion(task, question.id) ||
    question.gate !== undefined ||
    question.item !== undefined
  )
    return DEFAULT_CHAT_THEN_DO
  return {
    ...DEFAULT_CHAT_THEN_DO,
    [how]: `${DEFAULT_CHAT_THEN_DO[how]} ${appAnswerPickup(task.slug)}`,
  }
}

export async function terminalQuestions(
  ctx: Ctx,
  questions: Question[],
  how: ChatAsk = "waits",
  chatThenDo = DEFAULT_CHAT_THEN_DO,
) {
  return {
    your_turn: TERMINAL_YOUR_TURN,
    chat_questions: await chatQuestions(ctx, questions),
    then_do: chatThenDo[how],
    never: TERMINAL_NEVER,
  }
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
 * The question a Verify exit asks is QualityLayer's own: its words and choices (Keep among them) are
 * what the exit built, so an agent cannot reword the person's options.
 */
export async function asExitQuestion(ctx: Ctx, task: Host, input: unknown): Promise<unknown> {
  const given = input as { id?: unknown; recommended?: unknown; why?: unknown } | null
  if (typeof given?.id !== "string" || task.slug === undefined) return input
  const exit = await readVerifyExit(ctx, task)
  if (exit === null || exit.id !== given.id) return input
  const own = "dir" in task ? await exitQuestionNow(ctx, task as Task, exit) : exitQuestion(exit)
  return {
    ...own,
    ...(typeof given.recommended === "number" ? { recommended: given.recommended } : {}),
    ...(typeof given.why === "string" && given.why.trim() !== "" ? { why: given.why } : {}),
  }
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
