import { join } from "node:path"
import { NATIVE_AGENTS } from "../core/agents/ids.ts"
import { chatDocuments } from "../core/chat/documents.ts"
import { readCheckRecords } from "../core/checks.ts"
import { taskCost } from "../core/cost/index.ts"
import type { readBuildRecord } from "../core/docs/build-log.ts"
import { AGENTS_DIR, folderDoc, RECORDS_DIR } from "../core/docs/names.ts"
import { type Outline, progress } from "../core/docs/outline.ts"
import { prDescription as defaultPrDescription } from "../core/factory-runtime/pull-request.ts"
import { type Comment, helperOpen, readComments } from "../core/gate/comments.ts"
import { FINAL, type GateFile, passStandsNow } from "../core/gate/gate.ts"
import { planChanges } from "../core/gate/plan-diff.ts"
import { buildBase } from "../core/git/base.ts"
import { changedPaths } from "../core/git/changes.ts"
import { currentBranch } from "../core/git/repo.ts"
import { verifyChangedPaths } from "../core/git/verify-range.ts"
import { outsideLead } from "../core/handoff/outside.ts"
import { agentEntry, implementPrompt } from "../core/handoff/prompt.ts"
import { profileOf } from "../core/profile/name.ts"
import { liveAnswerRun, startAnswering } from "../core/review/answers.ts"
import { reviewComments } from "../core/review/comments.ts"
import { approveChoices, reviewOf } from "../core/review/detail.ts"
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
import {
  isCurrentLayout,
  isTerminal,
  readEvents,
  type Task,
  taskDocPath,
} from "../core/task/store.ts"
import { plannedSizeOf, type taskFlow } from "../core/task-flow.ts"
import { asComment, isStructured, readTeamComments } from "../core/team/comments.ts"
import { timeline } from "../core/timeline.ts"
import type { readAssignment } from "../core/verification.ts"
import type { Ctx } from "../ctx.ts"
import { filesIn } from "../files.ts"
import { buildBegan } from "./api-changes.ts"
import { summarise } from "./api-summary.ts"
import { decidedElsewhereOf, planSupport } from "./api-summary-helpers.ts"
import type {
  BuildSlice,
  DocEntry,
  ImplementOption,
  ImplementStart,
  Project,
  TaskDetail,
} from "./api-types.ts"
import { cachedPullRequest } from "./pull-request-poll.ts"
import { checkedReviewRange } from "./workflow-review.ts"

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
    slices: [],
    timeline: null,
    buildLog: null,
    quality: [],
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
    verification: [],
    showMe: [],
    evidence: [],
    review: null,
    me: await profileOf(ctx),
    items: [],
    parts: {},
    checked: { plan: [] },
    pages: [],
    ...(review ? { stops: await stopViews(ctx, task) } : {}),
  }
}

export async function buildImplementStart(
  ctx: Ctx,
  task: Task,
  flowed: Awaited<ReturnType<typeof taskFlow>>,
  outline: Outline | null,
): Promise<ImplementStart | null> {
  if (task.stage === "plan" || flowed === null) return null
  const planPath = taskDocPath(task, "plan")
  const planned =
    outline === null && (await ctx.fs.exists(planPath))
      ? plannedSizeOf(await ctx.fs.readFile(planPath))
      : null
  if (outline === null && planned === null) return null
  const size =
    outline !== null
      ? { slices: outline.slices.length, tasks: progress(outline).total }
      : { slices: planned?.slices ?? 0, tasks: planned?.tasks ?? 0, planned: true }
  const agents: ImplementOption[] = IMPLEMENT_AGENTS.map((agent) => {
    const start = implementPrompt(task, agent, flowed.line, size)
    return {
      agent: agent === "unknown" ? "other" : agent,
      name: agent === "unknown" ? "Other agent" : agentEntry(agent).name,
      prompt: start.prompt,
      advice: start.advice,
    }
  })
  return { slices: size.slices, tasks: size.tasks, agents, flowLine: flowed.line }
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
  outline: Outline | null
  logText: string | null
  record: Awaited<ReturnType<typeof readBuildRecord>>
  evidence: string[]
  checkedSource: Awaited<ReturnType<typeof readAssignment>>
  proofFiles?: boolean
}) {
  const { ctx, project, task, gateFile, outline, logText, record, evidence, checkedSource } = input

  const [
    page,
    timelineView,
    comments,
    events,
    prDescription,
    review,
    decidedElsewhere,
    planDiff,
    changedFiles,
    checkedChange,
  ] = await Promise.all([
    taskPage(ctx, task, gateFile).then(async (found) => ({
      items: found.items,
      parts: found.parts,
      checked: found.checked,
      summary: await summarise(ctx, project, task, found.items),
    })),
    outline !== null ? timeline(ctx, task, outline, logText ?? "") : null,
    Promise.all([readComments(ctx, task), readTeamComments(ctx, task), readReview(ctx, task)]).then(
      ([own, team, rev]) => [
        ...own,
        ...team.filter((c) => !isStructured(c)).map(asComment),
        ...reviewComments(rev),
      ],
    ),
    readEvents(ctx, task).then((all) => all.slice(-200)),
    defaultPrDescription(ctx, task),
    reviewOf(ctx, task, record, evidence, {
      withChanges: false,
      pullRequest: cachedPullRequest,
    }),
    decidedElsewhereOf(ctx, task, gateFile),
    planChanges(ctx, task),
    readTaskChangedFiles(ctx, task, input.proofFiles),
    checkedReviewRange(ctx, task, checkedSource)
      .then(
        async (rev) =>
          rev && {
            head: rev.range.head,
            files: (await verifyChangedPaths(ctx, rev.task, rev.range)).length,
          },
      )
      .catch(() => null),
  ])
  return {
    ...page,
    timelineView,
    comments,
    events,
    prDescription,
    review,
    decidedElsewhere,
    planDiff,
    changedFiles,
    checkedChange,
  }
}

export async function readReusedChecks(ctx: Ctx, task: Task): Promise<string[]> {
  return [
    ...new Map(
      (await readCheckRecords(ctx, task))
        .filter((r) => r.scope !== "base")
        .map((r) => [r.command, r]),
    ).values(),
  ]
    .filter((r) => r.reused && r.exit === 0)
    .map((r) => r.command)
}

export async function readReviewSection(input: {
  ctx: Ctx
  task: Task
  reviewing: boolean
  gateFile: GateFile | null
  checkedSource: Awaited<ReturnType<typeof readAssignment>>
  changedFiles: string[] | null
  review: TaskDetail["review"]
}) {
  const { ctx, task, reviewing, gateFile, checkedSource, changedFiles, review } = input
  // A shipped task shows its recorded approval. Only a live review needs to
  // compare the current checkout against the approval candidate.
  const reviewEvidence =
    task.stage !== "shipped" && gateFile?.finalReview?.code
      ? {
          reviewEvidence: {
            current: await passStandsNow(ctx, task),
            currentCode: gateFile.finalReview.code,
            checkedCode: checkedSource?.revision ?? null,
          },
        }
      : {}
  const findingsSection =
    reviewing || task.stage === "shipped"
      ? {
          findings: await lineFindings(ctx, task, changedFiles ?? []),
          anotherReviews: (await readAnotherRuns(ctx, task)).map(
            ({ findings: _f, pid: _p, ...run }) => run,
          ),
        }
      : {}
  const needsApproval =
    reviewing && gateFile?.target === FINAL && gateFile.decision === "pending" && !review?.approve
  const reviewApproval = needsApproval
    ? { reviewApproval: await approveChoices(ctx, task, await currentBranch(ctx, task.repoRoot)) }
    : {}
  return { ...reviewEvidence, ...findingsSection, ...reviewApproval }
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

export function buildSlicesFromOutline(outline: Outline | null): BuildSlice[] {
  return (outline?.slices ?? []).map((s) => ({
    n: s.n,
    title: s.title,
    validation: s.validation,
    tasks: s.tasks.map((t) => ({ id: t.id, title: t.title, checked: t.checked })),
  }))
}

export function mapVerificationRecord(
  record: Awaited<ReturnType<typeof readBuildRecord>>,
): TaskDetail["verification"] {
  return record.verification.map((i) => ({
    n: i.n,
    result: i.result,
    judge: i.judge,
    verdicts: i.verdicts.map(({ verdict, kind, subject, text }) => ({
      verdict,
      kind,
      subject,
      text,
    })),
  }))
}

export async function isInPersonReview(ctx: Ctx, task: Task): Promise<boolean> {
  return isCurrentLayout(task) && (await inPersonReview(ctx, task))
}
