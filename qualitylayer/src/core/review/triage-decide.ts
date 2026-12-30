// Recording and settling author triage decisions on review threads.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { replyToPullRequestThread } from "../ship/pr-reply.ts"
import type { Task } from "../task/store.ts"
import { DECISIONS, type DecisionKind, readReview, sayInReview } from "./threads.ts"
import { awaitsFix } from "./triage.ts"
import { bringInPullRequestThread, PR_PREFIX } from "./triage-pr.ts"

const KIND_WORDS: Record<DecisionKind, string> = {
  fix: "fix it as asked",
  other: "fix it differently",
  answer: "answer instead",
  replan: "replan",
}

type Decision = { kind: DecisionKind; words: string }

/** Where the checkout's code stands: a decision records it, and a fix is built once it has moved. */
export async function headOf(ctx: Ctx, task: Task): Promise<string> {
  const head = await ctx.git.run(task.repoRoot, ["rev-parse", "HEAD"])
  return head.code === 0 ? head.stdout.trim() : ""
}

/** The decision as asked: a known kind, and an answer always with the words the reviewer reads. */
function decisionOf(kind: string, note: string): Result<Decision> {
  if (!(DECISIONS as readonly string[]).includes(kind)) {
    return err({ code: "bad_args", message: `--as is one of ${DECISIONS.join(", ")}` })
  }
  const words = note.trim()
  return kind === "answer" && words === ""
    ? err({ code: "bad_args", message: "an answer needs --note: the reply the reviewer reads" })
    : ok({ kind: kind as DecisionKind, words })
}

/** The open thread a decision sits in; a code comment on the pull request enters the review here. */
async function openThreadToDecide(ctx: Ctx, task: Task, thread: string): Promise<Result<null>> {
  const find = async () => (await readReview(ctx, task)).threads.find((t) => t.id === thread)
  if ((await find()) === undefined && thread.startsWith(PR_PREFIX)) {
    const brought = await bringInPullRequestThread(ctx, task, thread.slice(PR_PREFIX.length))
    if (!brought.ok) return brought
  }
  const known = await find()
  return known === undefined || known.state !== "open"
    ? err({ code: "bad_args", message: `the review has no open thread "${thread}"` })
    : ok(null)
}

/**
 * Write the decision into the thread. An answer to a code comment is posted to GitHub first: only
 * here, because the author chose it. Its id is kept with the reply, so the author's own comment is
 * not read back as the reviewer's.
 */
async function recordDecision(
  ctx: Ctx,
  task: Task,
  thread: string,
  { kind, words }: Decision,
): Promise<Result<null>> {
  let posted: string | null = null
  if (kind === "answer" && thread.startsWith(PR_PREFIX)) {
    const reply = await replyToPullRequestThread(ctx, task, thread.slice(PR_PREFIX.length), words)
    if (!reply.ok) return reply
    posted = reply.data.comment
  }
  const text = kind === "answer" ? words : `Decided with you: ${words || KIND_WORDS[kind]}`
  const said = await sayInReview(ctx, task, {
    t: "reply",
    thread,
    text,
    ...(posted !== null ? { ref: posted } : {}),
  })
  if (!said.ok) return said
  const recorded = await sayInReview(ctx, task, {
    t: "decision",
    thread,
    kind,
    note: words || KIND_WORDS[kind],
    round: task.iterations,
    head: await headOf(ctx, task),
  })
  return recorded.ok ? ok(null) : recorded
}

/**
 * Write the author's decision into the thread: for an answer the words the reviewer reads, for the
 * others "Decided with you: …". The work itself happens after, and a new verify round settles it.
 */
export async function decideThread(
  ctx: Ctx,
  task: Task,
  thread: string,
  kind: string,
  note: string,
): Promise<Result<{ thread: string; kind: DecisionKind }>> {
  const decision = decisionOf(kind, note)
  if (!decision.ok) return decision
  const open = await openThreadToDecide(ctx, task, thread)
  if (!open.ok) return open
  const recorded = await recordDecision(ctx, task, thread, decision.data)
  return recorded.ok ? ok({ thread, kind: decision.data.kind }) : recorded
}

/**
 * A new verify round has passed since the author decided: the threads they agreed to fix are
 * resolved, and everyone who asked for changes is asked to review again. Returns how many threads
 * it settled.
 */
export async function settleDecisions(ctx: Ctx, task: Task): Promise<number> {
  const state = await readReview(ctx, task)
  const due = state.threads.filter(
    (t) => awaitsFix(t) && t.decision !== undefined && task.iterations > t.decision.round,
  )
  if (due.length === 0) return 0
  for (const thread of due) await sayInReview(ctx, task, { t: "resolve", thread: thread.id })
  for (const reviewer of state.reviewers) {
    if (reviewer.role === "team" && reviewer.state === "changes") {
      await sayInReview(ctx, task, { t: "rereview", to: reviewer.email ?? reviewer.name })
    }
  }
  return due.length
}
