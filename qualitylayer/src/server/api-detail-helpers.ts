import { join } from "node:path"
import { NATIVE_AGENTS } from "../core/agents/ids.ts"
import { chatDocuments } from "../core/chat/documents.ts"
import { taskCost } from "../core/cost/index.ts"
import { AGENTS_DIR, folderDoc, RECORDS_DIR } from "../core/docs/names.ts"
import { prDescription as defaultPrDescription } from "../core/factory-runtime/pull-request.ts"
import { type Comment, helperOpen, readComments } from "../core/gate/comments.ts"
import { FINAL, type GateFile } from "../core/gate/gate.ts"
import { planChanges } from "../core/gate/plan-diff.ts"
import { buildBase } from "../core/git/base.ts"
import { changedPaths } from "../core/git/changes.ts"
import { currentBranch } from "../core/git/repo.ts"
import { outsideLead } from "../core/handoff/outside.ts"
import { agentEntry, implementPrompt } from "../core/handoff/prompt.ts"
import { profileOf } from "../core/profile/name.ts"
import { liveAnswerRun, startAnswering } from "../core/review/answers.ts"
import { approveChoices } from "../core/review/approve-choices.ts"
import { reviewComments } from "../core/review/comments.ts"
import { lineFindings, readAnotherRuns } from "../core/review/findings.ts"
import { inPersonReview } from "../core/review/in-review.ts"
import { REVIEW_FILE } from "../core/review/review-only.ts"
import { readReviewProgress } from "../core/review/review-only-progress.ts"
import { readReviewRecord, readReviewStart } from "../core/review/review-only-task.ts"
import { readReview } from "../core/review/threads.ts"
import { readPullRequestRecord } from "../core/ship/pr-record.ts"
import { shippedFacts } from "../core/ship/shipped.ts"
import { stopViews } from "../core/stop/views.ts"
import { taskPage } from "../core/task/items.ts"
import { isCurrentLayout, isTerminal, readEvents, type Task } from "../core/task/store.ts"
import { asComment, isStructured, readTeamComments } from "../core/team/comments.ts"
import type { Ctx } from "../ctx.ts"
import { filesIn } from "../files.ts"
import { buildBegan } from "./api-changes.ts"
import { summarise } from "./api-summary.ts"
import { decidedElsewhereOf, planSupport } from "./api-summary-helpers.ts"
import type { DocEntry, ImplementOption, ImplementStart, Project, TaskDetail } from "./api-types.ts"
import { cachedPullRequest } from "./pull-request-poll.ts"

const IMPLEMENT_AGENTS = [...NATIVE_AGENTS, "unknown"] as const
export const EVIDENCE_NAME = /^(?:[A-Za-z0-9][A-Za-z0-9._-]*\/)*[A-Za-z0-9][A-Za-z0-9._-]*$/

async function listNames(ctx: Ctx, dir: string): Promise<string[]> {
  if (!(await ctx.fs.exists(dir))) return []
  try {
    return await filesIn(ctx.fs, dir)
  } catch {
    return []
  }
}

export async function answerQuestions(ctx: Ctx, task: Task, comments: readonly Comment[]) {
  if (!comments.some(helperOpen)) return
  await startAnswering(ctx, task).catch(() => {})
}

export async function answering(
  ctx: Ctx,
  task: Task,
  comments: readonly Comment[],
): Promise<TaskDetail["answering"]> {
  const open = comments.filter(helperOpen)
  if (open.length === 0) return null
  const run = await liveAnswerRun(ctx, task)
  if (run === null) await answerQuestions(ctx, task, comments)
  return {
    helper: run?.helper ?? null,
    waiting: open.length,
    since: Math.min(...open.map((c) => c.created)),
  }
}

export async function readChatTaskDetail(
  ctx: Ctx,
  project: Project,
  task: Task,
): Promise<TaskDetail> {
  const outside = isTerminal(task.stage) ? null : await outsideLead(ctx, task)
  const review = task.type === "review"
  const chatDocs = review ? [] : Object.values(await chatDocuments(ctx, task))
  const reviewed = review ? await readReviewRecord(ctx, task) : null
  return {
    ...(await summarise(ctx, project, task)),
    ...(outside === null ? {} : { outside }),
    ...(review
      ? {
          reviewOnly: {
            start: await readReviewStart(ctx, task),
            record: reviewed,
            ...(reviewed === null ? { progress: await readReviewProgress(ctx, task) } : {}),
          },
        }
      : {}),
    flow: null,
    implementStart: null,
    docs: [
      ...(review
        ? [
            {
              name: REVIEW_FILE,
              label: "Review",
              exists: reviewed !== null,
              status: "",
              approved: false,
            },
          ]
        : [
            {
              name: folderDoc("plan"),
              label: "Chat",
              exists: true,
              status: "task",
              approved: false,
            },
          ]),
      ...chatDocs.map((doc) => ({
        name: doc.name,
        label: doc.name === "chat-plan.md" ? "Chat plan" : "Chat slices",
        exists: doc.exists,
        status: "",
        approved: false,
      })),
    ],
    comments: [],
    events: (await readEvents(ctx, task)).slice(-200),
    prDescription: null,
    showMe: [],
    evidence: [],
    pr: null,
    me: await profileOf(ctx),
    items: [],
    parts: {},
    pages: [],
    ...(review ? { stops: await stopViews(ctx, task) } : {}),
  }
}

/** What another agent is given to build the task: its prompt, by agent. */
export function buildImplementStart(task: Task): ImplementStart | null {
  if (task.stage === "plan") return null
  const agents: ImplementOption[] = IMPLEMENT_AGENTS.map((agent) => {
    const { prompt, advice } = implementPrompt(task, agent, "", {
      slices: 0,
      tasks: 0,
      planned: true,
    })
    return {
      agent: agent === "unknown" ? "other" : agent,
      name: agent === "unknown" ? "Other agent" : agentEntry(agent).name,
      prompt,
      advice,
    }
  })
  return { agents }
}

export async function collectTaskFilesAndEvidence(ctx: Ctx, task: Task, docs: DocEntry[]) {
  const showMe = (await listNames(ctx, join(task.dir, "artifacts")))
    .filter((name) => name.startsWith("show-me-") && name.endsWith(".html"))
    .map((name) => ({
      name,
      title: name
        .replace(/^show-me-/, "")
        .replace(/\.html$/, "")
        .replaceAll("-", " "),
    }))
  const evidence = (await filesIn(ctx.fs, join(task.dir, "evidence"), true)).filter((name) =>
    EVIDENCE_NAME.test(name),
  )
  const records = await filesIn(ctx.fs, join(task.dir, RECORDS_DIR), true)
  const agents = isCurrentLayout(task)
    ? await filesIn(ctx.fs, join(task.dir, AGENTS_DIR), true)
    : docs
        .filter(({ name }) => name.startsWith(`${AGENTS_DIR}/`))
        .map(({ name }) => name.slice(AGENTS_DIR.length + 1))
  const support = await planSupport(ctx, task)
  return { showMe, evidence, records, agents, support }
}

async function readTaskChangedFiles(
  ctx: Ctx,
  task: Task,
  proofFiles: boolean | undefined,
): Promise<string[] | null> {
  const needed = proofFiles ?? ["verify", "shipped"].includes(task.stage)
  if (!needed) return null
  const base = await buildBase(ctx, task)
  if (base === null) return null
  return changedPaths(ctx, task.repoRoot, base, { since: await buildBegan(ctx, task) })
}

export async function readDetailCollections(input: {
  ctx: Ctx
  project: Project
  task: Task
  gateFile: GateFile | null
  proofFiles?: boolean
}) {
  const { ctx, project, task, gateFile } = input

  const [page, comments, events, prDescription, pr, decidedElsewhere, planDiff, changedFiles] =
    await Promise.all([
      taskPage(ctx, task, gateFile).then(async (found) => ({
        items: found.items,
        parts: found.parts,
        summary: await summarise(ctx, project, task, found.items),
      })),
      Promise.all([
        readComments(ctx, task),
        readTeamComments(ctx, task),
        readReview(ctx, task),
      ]).then(([own, team, rev]) => [
        ...own,
        ...team.filter((c) => !isStructured(c)).map(asComment),
        ...reviewComments(rev),
      ]),
      readEvents(ctx, task).then((all) => all.slice(-200)),
      defaultPrDescription(ctx, task),
      cachedPullRequest(ctx, task),
      decidedElsewhereOf(ctx, task, gateFile),
      planChanges(ctx, task),
      readTaskChangedFiles(ctx, task, input.proofFiles),
    ])
  return {
    ...page,
    comments,
    events,
    prDescription,
    pr,
    decidedElsewhere,
    planDiff,
    changedFiles,
  }
}

export async function readReviewSection(input: {
  ctx: Ctx
  task: Task
  reviewing: boolean
  gateFile: GateFile | null
  changedFiles: string[] | null
}) {
  const { ctx, task, reviewing, gateFile, changedFiles } = input
  const findingsSection =
    reviewing || task.stage === "shipped"
      ? {
          findings: await lineFindings(ctx, task, changedFiles ?? []),
          anotherReviews: (await readAnotherRuns(ctx, task)).map(
            ({ findings: _f, pid: _p, ...run }) => run,
          ),
        }
      : {}
  const needsApproval = reviewing && gateFile?.target === FINAL && gateFile.decision === "pending"
  const reviewApproval = needsApproval
    ? { reviewApproval: await approveChoices(ctx, task, await currentBranch(ctx, task.repoRoot)) }
    : {}
  return { ...findingsSection, ...reviewApproval }
}

export async function readShippedDetail(
  ctx: Ctx,
  task: Task,
  shippedPr: Awaited<ReturnType<typeof cachedPullRequest>>,
) {
  if (task.stage !== "shipped") return {}
  const total = (await taskCost(ctx, task)).total
  const prText = (await readPullRequestRecord(ctx, task))?.text
  return {
    ...(prText !== undefined ? { prText } : {}),
    shipped: await shippedFacts(ctx, task, {
      pr: shippedPr,
      usd: total.usd,
      unpriced: total.usd === null || (total.unpriced ?? []).some((row) => row.tokens > 0),
    }),
  }
}

export async function isInPersonReview(ctx: Ctx, task: Task): Promise<boolean> {
  return isCurrentLayout(task) && (await inPersonReview(ctx, task))
}
