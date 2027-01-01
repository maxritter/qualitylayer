// What the QualityLayer panel in Herdr Desktop shows: one compact view of the task in the focused
// terminal's folder, or Home's Needs you and Running rows. The panel only draws this view and sends the
// person's moves to the App's own routes (question answers, gate, build-here, comments); every rule
// stays here and in the App's server.
import { AGENT_NAMES } from "../core/agents/ids.ts"
import { readLedger } from "../core/board/store.ts"
import { readGate } from "../core/gate/gate-types.ts"
import { type BoardRow, collectBoard, partOf, readBoard } from "../core/status/board.ts"
import { stopLead } from "../core/stop/lead.ts"
import { approvedThere, askedThere } from "../core/task/asked-there.ts"
import type { Question } from "../core/task/question-types.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import type { QuestionBatch } from "../interaction/contracts.ts"
import { listAllTasks, listProjects, type TaskDetail, type TaskSummary, taskDetail } from "./api.ts"
import { locate } from "./api-locate.ts"
import { type GuardConfig, hasKeyHeader } from "./guard.ts"
import { herdrArtifacts } from "./herdr-view-artifacts.ts"
import { herdrMemory } from "./herdr-view-memory.ts"
import { projectForFolder, taskForFolder } from "./herdr-view-model.ts"
import {
  type HerdrStage,
  type HerdrStep,
  stagesOf,
  stepOfStage,
  viewRevision,
} from "./herdr-view-steps.ts"
import { json } from "./http-result.ts"
import { turnSnapshot } from "./interaction-turn.ts"

export type HerdrProjectRef = { id: string; name: string }

export type HerdrRow = Pick<BoardRow, "id" | "title" | "project" | "agent" | "words" | "since"> & {
  stage: HerdrStep
}

export type HerdrQuestion = {
  id: string
  batch: string | null
  revision: string | null
  /** The batch's topic ("Scope and limits") and its strip: this question's place in it. */
  title: string | null
  place: number
  count: number
  question: string
  why: string | null
  choices: { label: string; detail: string | null }[]
  recommended: number
  multi: boolean
  /** Every open question of the batch takes its recommendation in one move. */
  takeAll: { id: string; choice: number; revision: string | null }[]
}

export type HerdrTask = {
  id: string
  title: string
  project: string
  agent: string | null
  stage: string
  branch: string | null
  link: string | null
  /** The task's runtime folder: the panel watches it and reads the view again when it changes. */
  watch: string | null
}

export type HerdrView =
  | {
      kind: "board"
      project: HerdrProjectRef | null
      needs: HerdrRow[]
      running: HerdrRow[]
      /** How many there are; the rows are the first three, as on Home. */
      counts: { needs: number; running: number }
      /** The task of the focused terminal's folder: the list marks its row. */
      here: string | null
      readyCards: number
      rev: string
    }
  | {
      kind: "task"
      project: HerdrProjectRef | null
      task: HerdrTask
      /** What the person can do now; `agents` while the agents work. */
      turn: "question" | "plan" | "verify" | "agents"
      words: string
      /** The App lists it under Needs you: a move of the person's, here or in the App. */
      needsYou: boolean
      counts: { needs: number; running: number }
      question: HerdrQuestion | null
      /** The task's stages as the App's track shows them, each with what the panel draws for it. */
      stages: HerdrStage[]
      /** The approval that waits, for the panel's own buttons. */
      gateId: string | null
      /** Approving builds in the planning session waiting in the agent's terminal, when there is one. */
      buildHere: { agent: string | null; label: string } | null
      /** How many files the change holds. */
      files: number
      rev: string
    }

const rowOf = (row: BoardRow, stages: Map<string, string>): HerdrRow => ({
  stage: stepOfStage(stages.get(row.id) ?? "plan"),
  id: row.id,
  title: row.title,
  project: row.project,
  agent: row.agent,
  words: row.words,
  since: row.since,
})

/** The agent's display name; a session that names no known agent ("unknown", "other") shows none. */
const agentName = (id: string | null | undefined): string | null =>
  id ? (AGENT_NAMES[id as keyof typeof AGENT_NAMES] ?? null) : null

// ---------------------------------------------------------------- the step's parts

/** The batch's members, answered ones too, as the App's strip shows them: its links name every member. */
function memberIds(batch: QuestionBatch | null, open: Question[]): string[] {
  const ids = [...(batch?.links ?? []).map((l) => l.questionId), ...open.map((q) => q.id)]
  return [...new Set(ids.filter((id): id is string => typeof id === "string"))]
}

/** The panel draws a choice's reasons as the sentences of one text. */
const asSentence = (words: string): string => (/[.;!?]$/.test(words) ? words : `${words}.`)

function questionOf(
  batch: QuestionBatch | null,
  questions: Question[],
  answered: { id?: string }[],
): HerdrQuestion | null {
  const open = questions.filter((q) => !q.gate)
  const q = open[0]
  if (q === undefined) return null
  const members = memberIds(batch, open)
  const done = answered.filter((a) => a.id !== undefined && members.includes(a.id)).length
  return {
    id: q.id,
    batch: batch?.id ?? null,
    revision: q.revision ?? null,
    title: batch?.title ?? null,
    place: done + 1,
    count: Math.max(members.length, done + open.length),
    question: q.question,
    why: q.why ?? null,
    choices: q.choices.map(({ label, detail, facts }) => ({
      label,
      detail: [...(detail ? [detail] : []), ...(facts ?? [])].map(asSentence).join(" ") || null,
    })),
    recommended: q.recommended,
    multi: q.multi === true,
    takeAll: open
      .filter((m) => !m.multi && m.choices.every((c) => !("confirm" in c && c.confirm)))
      .map((m) => ({ id: m.id, choice: m.recommended, revision: m.revision ?? null })),
  }
}

async function buildHereOf(
  ctx: Ctx,
  detail: TaskDetail,
  agent: string | null,
  task: Task | null,
): Promise<{ agent: string | null; label: string } | null> {
  const gate = task ? await readGate(ctx, task) : null
  if (!gate?.session) return null
  return {
    agent: detail.session?.agent ?? null,
    label: agent ? `Build in ${agent} · your agent` : "Build in your own agent",
  }
}

const LEADS_KEPT = 64
/** A page's opening words by its digest: the panel asks every few seconds, a page changes rarely. */
const leadCache = new Map<string, string>()

async function leadsOf(
  ctx: Ctx,
  detail: TaskDetail,
  task: Task | null,
): Promise<Map<string, string>> {
  const leads = new Map<string, string>()
  if (task === null) return leads
  for (const [stop, { page }] of Object.entries(detail.stops ?? {})) {
    if (page === null) continue
    const key = `${detail.id}:${stop}:${page.revision}`
    const lead = leadCache.get(key) ?? (await stopLead(ctx, task, stop))
    if (leadCache.size >= LEADS_KEPT) leadCache.clear()
    leadCache.set(key, lead)
    leads.set(stop, lead)
  }
  return leads
}

function turnOf(
  detail: TaskDetail,
  question: HerdrQuestion | null,
): "question" | "plan" | "verify" | "agents" {
  if (question !== null) return "question"
  if (detail.action === "review" && detail.stage === "plan") return "plan"
  if (detail.action === "final") return "verify"
  return "agents"
}

// ---------------------------------------------------------------- the view

async function countReadyCards(ctx: Ctx, projectId: string | null): Promise<number> {
  if (!projectId) return 0
  try {
    const ledger = await readLedger(ctx, { id: projectId })
    return ledger.cards.filter((c) => c.state === "idea" || c.state === "scheduled").length
  } catch {
    return 0
  }
}

async function boardView(
  ctx: Ctx,
  folder: string | null,
  tasks: readonly TaskSummary[],
  here: string | null,
): Promise<Result<HerdrView>> {
  const [board, projects] = await Promise.all([readBoard(ctx), listProjects(ctx)])
  const matched = projectForFolder(projects, folder)
  const readyCards = await countReadyCards(ctx, matched?.id ?? null)
  const stages = new Map(tasks.map((t) => [t.id, t.stage]))
  const body = {
    kind: "board" as const,
    project: matched ? { id: matched.id, name: matched.name } : null,
    needs: board.needs.rows.map((r) => rowOf(r, stages)),
    running: board.running.rows.map((r) => rowOf(r, stages)),
    counts: { needs: board.needs.count, running: board.running.count },
    here,
    readyCards,
  }
  return ok({ ...body, rev: viewRevision(body) })
}

async function taskView(
  ctx: Ctx,
  summary: TaskSummary,
  now: number,
  counts: { needs: number; running: number },
): Promise<Result<HerdrView>> {
  const read = await taskDetail(ctx, summary.id)
  if (!read.ok) return err(read.error)
  const detail = read.data
  const turn = await turnSnapshot(detail, ctx)
  const signals = detail.live?.signals
  // The panel stands beside the terminal: what the agent asks there is not asked a second time here.
  const question = askedThere(detail, turn.questions, signals, now)
    ? null
    : questionOf(turn.batch, turn.questions, turn.answered)
  const asked = turnOf(detail, question)
  const step = asked !== "question" && approvedThere(detail, signals, now) ? "agents" : asked
  const agent = agentName(detail.session?.agent)
  // This task's row, read now: the shared board copy may be up to 15 s old after a decision.
  const own = collectBoard([summary], {
    now,
    port: null,
    watchPullRequests: false,
  })
  const row = [...own.needs, ...own.running].find((r) => r.id === detail.id)
  const found = await locate(ctx, detail.id)
  const locatedTask = found.ok ? found.data.task : null
  const projectName = detail.projectName ?? detail.project
  const needsYou = own.needs.some((r) => r.id === detail.id)
  const body = {
    kind: "task" as const,
    project: { id: detail.project, name: projectName },
    task: {
      id: detail.id,
      title: detail.title,
      project: projectName,
      agent,
      stage: detail.stage,
      branch: detail.branch ?? null,
      link: row?.link ?? null,
      watch: locatedTask?.runtimeDir ?? null,
    },
    turn: step,
    words: row?.words ?? "",
    needsYou,
    counts,
    question,
    stages: stagesOf(detail, {
      now,
      needsYou,
      turn,
      leads: await leadsOf(ctx, detail, locatedTask),
    }),
    gateId: detail.gate?.id ?? null,
    buildHere: await buildHereOf(ctx, detail, agent, locatedTask),
    files: detail.changedFiles?.length ?? 0,
  }
  return ok({ ...body, rev: viewRevision(body) })
}

/**
 * The panel's view for the focused terminal's folder; with no folder or no task there, the board. A
 * task the person opened from the list wins over the folder; `list` asks for the board anyway.
 */
export async function herdrView(
  ctx: Ctx,
  folder: string | null,
  taskId: string | null = null,
  list = false,
): Promise<Result<HerdrView>> {
  const tasks = await listAllTasks(ctx)
  const opened = taskId ? tasks.find((t) => t.id === taskId) : undefined
  // Home's own Needs you answer, so a task with an open question counts as waiting like a gate does.
  const now = ctx.clock.now()
  const needs = new Set(tasks.filter((t) => partOf(t, now, false) === "needs").map((t) => t.id))
  const here = folder ? taskForFolder(tasks, folder, needs) : null
  const summary = opened ?? here
  if (list || summary === null) return boardView(ctx, folder, tasks, here?.id ?? null)
  const live = collectBoard(tasks, { now, port: null, watchPullRequests: false })
  return taskView(ctx, summary, now, { needs: live.needs.length, running: live.running.length })
}

type HerdrHandler = (ctx: Ctx, params: URLSearchParams) => Promise<Result<unknown>>

const HERDR_ROUTES = new Map<string, HerdrHandler>([
  [
    "/api/herdr/view",
    (ctx, params) =>
      herdrView(ctx, params.get("folder"), params.get("task"), params.get("list") === "1"),
  ],
  ["/api/herdr/artifacts", (ctx, params) => herdrArtifacts(ctx, params.get("folder"))],
  ["/api/herdr/memory", (ctx, params) => herdrMemory(ctx, params.get("folder"))],
])

/**
 * Herdr Desktop's routes: `GET /api/herdr/{view,artifacts,memory}`, and `POST /api/herdr/session`,
 * where the panel trades the App's key for a session of its own. The person's clicks there carry it.
 */
export async function herdrRoute(
  ctx: Ctx,
  checked: GuardConfig,
  request: Request,
  url: URL,
): Promise<Response | null> {
  if (request.method === "POST" && url.pathname === "/api/herdr/session") {
    if (!checked.sessions || !hasKeyHeader(request, checked)) return null
    return json(ok({ session: await checked.sessions.start(true, "interactive") }))
  }
  if (request.method !== "GET") return null
  const handler = HERDR_ROUTES.get(url.pathname)
  if (!handler) return null
  return json(await handler(ctx, url.searchParams))
}
