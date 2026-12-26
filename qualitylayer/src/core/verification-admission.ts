// What a judge may read: the task's own commits, the working tree, or the candidate the person chose.

import type { Ctx } from "../ctx.ts"
import { type JudgeInputs, judgeInputs, RecordedHistoryRewritten } from "./git/judge-inputs.ts"
import { OwnedTreeMoved } from "./git/owned-tree.ts"
import { selectedReviewCandidate } from "./review-candidate.ts"
import type { Task } from "./task/store.ts"
import type { JudgeAdmission } from "./verification-types.ts"

function unownedFallback(
  cause: unknown,
  currentHead: string | undefined,
): { message: string; head: string | undefined } {
  // Never deadlock Verify on commit-registration or rewritten-history receipts: always inspect
  // git diff <base>...HEAD plus staged/unstaged working tree plus untracked files.
  if (cause instanceof RecordedHistoryRewritten)
    return {
      message: `${cause.message}. Reviewing the current working tree (git diff <base>...HEAD plus staged/unstaged edits and untracked files)`,
      head: cause.head,
    }
  if (cause instanceof OwnedTreeMoved)
    return {
      message:
        "Reviewing the current working tree (git diff <base>...HEAD plus staged/unstaged edits and untracked files)",
      head: currentHead,
    }
  return {
    message:
      "Reviewing the current working tree (git diff <base>...HEAD plus staged/unstaged edits and untracked files)",
    head: currentHead,
  }
}

/** The judge reads and runs the working tree; `source` records the task's own commits when known. */
export async function prepareJudgeAdmission(ctx: Ctx, task: Task): Promise<JudgeAdmission> {
  const selected = await selectedReviewCandidate(ctx, task)
  if (selected) {
    const { checkout, head } = selected.choice
    if (task.repoRoot !== checkout)
      throw new Error("Start the review in the selected candidate's checkout.")
    return {
      source: null,
      head,
      recovery: selected.id,
      note: `The person chose commit ${head} in ${checkout} for a fresh whole-candidate review. Check the entire candidate against the approved Plan. Earlier checks, security results and verdicts belong to their original revisions. No task-slice ownership is claimed.`,
    }
  }
  const rev = await ctx.git.run(task.repoRoot, ["rev-parse", "HEAD"])
  const currentHead = rev.code === 0 ? rev.stdout.trim() : undefined
  let source: JudgeInputs | null = null
  let unowned: { message: string; head: string | undefined } | null = null
  if (rev.code === 0 && /^[a-f0-9]{40,64}$/.test(rev.stdout.trim())) {
    try {
      source = await judgeInputs(ctx, task)
    } catch (cause) {
      unowned = unownedFallback(cause, currentHead)
    }
  }
  const head = unowned?.head ?? currentHead
  return {
    source,
    head,
    ...(unowned
      ? {
          note: `${unowned.message.replace(/\.$/, "")}. Read and run the current working tree in full (HEAD ${head ?? "unknown"} plus local edits). The diff against the effective base includes tracked working edits with the normal exclusions; inspect directly the untracked files it does not leave out. No committed-source ownership is claimed.`,
        }
      : {}),
  }
}
