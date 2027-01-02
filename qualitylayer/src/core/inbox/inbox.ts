// Plain git-folder Inbox: lists waiting tasks, reads plain task folders (`01-plan.md` or `plan.md`,
// `.html` mockups, `.mmd` Mermaid diagrams) and manages inline decision/comment threads. Approvals
// and change requests go through `gate decide` (cli/commands/inbox.ts): only a person approves.

import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { linkedTask } from "../board/progress.ts"
import { supervised } from "../factory-runtime/background.ts"
import { addComment, type Comment, readComments, resolveComments } from "../gate/comments.ts"
import { type GateFile, readGate } from "../gate/gate-types.ts"
import { resolveRepo } from "../paths.ts"
import { managerStatus, type WaitingOn } from "../status/manager.ts"
import { isArchived } from "../task/archive.ts"
import { openQuestion } from "../task/question.ts"
import { listTasks, loadTask, resolveTask, type Task } from "../task/store.ts"
import { type InboxFolderFiles, scanFolderFiles } from "./folder-files.ts"

export type { InboxFolderFiles }

export type InboxItem = {
  slug: string
  title: string
  stage: string
  needsAttention: boolean
  waitingOn: "approval" | "question" | "comments" | null
  openComments: number
  hasOpenQuestion: boolean
  gate: {
    target: string
    decision: GateFile["decision"]
    settled: boolean
    id?: string
  } | null
  files: InboxFolderFiles
}

export type InboxTaskDetail = InboxItem & {
  dir: string
  planContent: string | null
  comments: Comment[]
  question: { id: string; question: string; choices: { label: string; detail?: string }[] } | null
}

/** The decisions an Inbox command can take, by the reason `status` gives (status/waiting-on.ts). */
const DECIDES: Partial<Record<WaitingOn["reason"], InboxItem["waitingOn"]>> = {
  plan_approval: "approval",
  final_review: "approval",
  stage_decision: "approval",
  question: "question",
}

async function summarizeTask(ctx: Ctx, task: Task): Promise<InboxItem> {
  const gate = await readGate(ctx, task)
  const [{ waiting_on }, comments, question, files] = await Promise.all([
    managerStatus(ctx, task, [], gate),
    readComments(ctx, task).catch(() => [] as Comment[]),
    openQuestion(ctx, task).catch(() => null),
    scanFolderFiles(ctx, task.dir),
  ])
  const openComments = comments.filter(
    (comment) => comment.resolved === undefined && comment.answer === undefined,
  ).length
  const waitingOn = DECIDES[waiting_on.reason] ?? (openComments > 0 ? "comments" : null)
  return {
    slug: task.slug,
    title: task.title,
    stage: task.stage,
    needsAttention: waitingOn !== null,
    waitingOn,
    openComments,
    hasOpenQuestion: question !== null,
    gate: gate
      ? {
          target: gate.target,
          decision: gate.decision,
          settled: gate.settled === true,
          ...(gate.id ? { id: gate.id } : {}),
        }
      : null,
    files,
  }
}

/** List all active tasks in the repository, ordered with waiting/"Needs you" items first. */
export async function listInbox(ctx: Ctx): Promise<Result<{ items: InboxItem[] }>> {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  const tasks = supervised(await listTasks(ctx, repo.data))
  const items: InboxItem[] = []
  for (const task of tasks) {
    if (task.stage === "abandoned" || (await isArchived(ctx, task))) continue
    items.push(await summarizeTask(ctx, task))
  }
  items.sort((a, b) => Number(b.needsAttention) - Number(a.needsAttention))
  return ok({ items })
}

/** The task an Inbox command names, or the active one. */
export async function resolveInboxTask(ctx: Ctx, slug?: string): Promise<Result<Task>> {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  if (slug) {
    const found = await loadTask(ctx, repo.data, slug)
    return found !== null
      ? ok(found)
      : err({ code: "no_task", message: `no task "${slug}" in this repository` })
  }
  const active = await resolveTask(ctx, repo.data)
  return active !== null
    ? ok(active)
    : err({
        code: "no_task",
        message: "no active task; pass a task slug or run qualitylayer inbox",
      })
}

/** The task to read: one of this checkout, else where it is worked on, by its name or as `<project>~<task>`. */
async function readableTask(ctx: Ctx, slug?: string): Promise<Result<Task>> {
  const here = await resolveInboxTask(ctx, slug)
  const repo = here.ok || !slug ? null : await resolveRepo(ctx)
  if (!repo?.ok) return here
  const ref = slug?.includes("~") ? slug : `${repo.data.id}~${slug}`
  const there = await linkedTask(ctx, repo.data, ref).catch(() => null)
  return there === null ? here : ok(there)
}

/** Inspect one task's plain folder assets (`plan.md`, `.html`, `.mmd`), comments, question, and gate. */
export async function inspectInboxTask(ctx: Ctx, slug?: string): Promise<Result<InboxTaskDetail>> {
  const found = await readableTask(ctx, slug)
  if (!found.ok) return found
  const task = found.data
  const [summary, comments, question] = await Promise.all([
    summarizeTask(ctx, task),
    readComments(ctx, task).catch(() => [] as Comment[]),
    openQuestion(ctx, task).catch(() => null),
  ])
  const planContent =
    summary.files.plan !== null
      ? await ctx.fs.readFile(join(task.dir, summary.files.plan)).catch(() => null)
      : null
  return ok({
    ...summary,
    dir: task.dir,
    planContent,
    comments,
    question: question
      ? {
          id: question.id,
          question: question.question,
          choices: question.choices.map((c) => ({
            label: c.label,
            ...(c.detail ? { detail: c.detail } : {}),
          })),
        }
      : null,
  })
}

/** Add an inline comment/decision thread on any file in a task folder (`plan.md`, `.html`, `.mmd`, diff). */
export async function commentInboxTask(
  ctx: Ctx,
  input: { slug?: string; doc?: string; text: string; quote?: string },
): Promise<Result<{ id: string; doc: string; remark: string }>> {
  const text = input.text.trim()
  if (text === "") return err({ code: "bad_args", message: "comment text cannot be empty" })
  const found = await resolveInboxTask(ctx, input.slug)
  if (!found.ok) return found
  const task = found.data
  const files = await scanFolderFiles(ctx, task.dir)
  const doc = input.doc?.trim() || files.plan || "01-plan.md"
  const added = await addComment(ctx, task, {
    doc,
    remark: text,
    via: "chat",
    ...(input.quote ? { quote: input.quote } : {}),
  })
  // Not marked handed over: it waits like a comment left in the App, so the agent's next reply,
  // `gate wait` or `comments take` carries it.
  return ok({ id: added.id, doc: added.doc, remark: added.remark })
}

/** Resolve one or more inline comment threads on a task. */
export async function resolveInboxComments(
  ctx: Ctx,
  input: { slug?: string; ids: string[]; answer: string },
): Promise<Result<{ resolved: string[] }>> {
  const found = await resolveInboxTask(ctx, input.slug)
  if (!found.ok) return found
  const result = await resolveComments(
    ctx,
    found.data,
    input.ids,
    input.answer.trim() || "Resolved.",
  )
  return ok({ resolved: result.resolved })
}
