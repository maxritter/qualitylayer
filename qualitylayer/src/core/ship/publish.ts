// The three steps the Create pull request sheet takes one after the other (commit, push, create), each
// only on the person's click and each safe to take again: what an earlier try did is found, never redone.

import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { recordOwnCommit } from "../git/own-commits.ts"
import { patchReadme, type Task } from "../task/store.ts"
import { type Committed, commitApproved } from "./commit-approved.ts"
import type { Stopped } from "./commit-stopped.ts"
import { updateRecord } from "./landing-record.ts"
import { askingGit, forgetGit, personGit } from "./person-git.ts"
import { textToSend, WITHOUT } from "./pr-pictures.ts"
import { readPullRequestRecord } from "./pr-record.ts"
import { createStep } from "./publish-create.ts"
import { openedByHand } from "./publish-facts.ts"
import { settlePublication } from "./publish-gate.ts"
import {
  elsewhere,
  NOT_YET,
  type PublishInput,
  type PublishStep,
  type StepResult,
} from "./publish-step.ts"
import {
  blockedBy,
  branchTaken,
  freeBranch,
  needsBranch,
  refuse,
  revisionOf,
  type Subject,
  said,
  subjectOf,
  uncommitted,
} from "./publish-subject.ts"
import { branchHolds } from "./pull-request-commands.ts"
import { nothingToPush } from "./pull-request-open.ts"
import { notePushed, type PushTarget, pushShown, pushTarget } from "./push-target.ts"

export type { PublishInput, PublishStep, StepResult } from "./publish-step.ts"

/** The branch to create, or why its name does not do; null when the work is on a branch already. */
async function newBranchFor(
  ctx: Ctx,
  task: Task,
  subject: Subject,
  asked: string,
): Promise<Result<string | null>> {
  if (!needsBranch(subject)) return ok(null)
  const name = asked === "" ? await freeBranch(ctx, task) : asked
  const valid = await ctx.git.run(task.repoRoot, ["check-ref-format", "--branch", name])
  if (valid.code !== 0 || name.startsWith("-"))
    return refuse(`"${name}" is not a name Git takes for a branch.`)
  if (name === subject.base) return refuse(`The change cannot be committed to ${subject.base}.`)
  if (await branchTaken(ctx, task, name))
    return refuse(`A branch named ${name} already exists. Pick another name.`)
  return ok(name)
}

/** The commit is the approved work from now on: landing follows it, and nothing asks for it again. */
async function keepCommit(ctx: Ctx, task: Task, subject: Subject, made: Committed): Promise<void> {
  if (subject.record !== null)
    await updateRecord(ctx, task, (fresh) => {
      if (fresh === null || fresh.landed !== null || fresh.approvedHead !== subject.head)
        return null
      const { checked: _checked, ...rest } = fresh
      return {
        ...rest,
        approvedHead: made.commit,
        branch: made.branch,
        change: { committed: true, open: {} },
      }
    })
  if (made.branch !== "" && made.branch !== task.branch)
    await patchReadme(ctx, task, { branch: made.branch })
  // The commit is the task's own work for Files and Code review; without it they still show the files.
  await recordOwnCommit(ctx, task, made.commit).catch(() => undefined)
}

async function commitStep(
  ctx: Ctx,
  task: Task,
  subject: Subject,
  _target: PushTarget,
  input: PublishInput,
): Promise<Result<StepResult>> {
  if (uncommitted(subject).length === 0)
    return ok({ done: true, commit: subject.head, branch: subject.branch ?? "", subject: "" })
  const blocked = await blockedBy(ctx, task, subject)
  if (blocked) {
    const why = blocked.why.replace(/\.$/, "")
    return ok({ done: false, state: "Nothing was committed or pushed.", ...blocked, why })
  }
  const newBranch = await newBranchFor(ctx, task, subject, said(input.branch))
  if (!newBranch.ok) return newBranch
  const made = await commitApproved(ctx, task.repoRoot, {
    head: subject.head,
    open: subject.change.open,
    message: said(input.message),
    on: subject.here,
    newBranch: newBranch.data,
  })
  if (made.done) await keepCommit(ctx, task, subject, made)
  return ok(made)
}

/** Whether the approved commit can go out from its branch, or why nothing does. */
async function pushProblem(ctx: Ctx, task: Task, subject: Subject): Promise<string | null> {
  const { branch, base, head } = subject
  if (branch === null || branch === base)
    return `The change is on ${base}, which is never pushed here`
  if (uncommitted(subject).length > 0) return "The change is not committed yet"
  if (await nothingToPush(ctx, task, head, base)) return `${branch} holds no commit ${base} lacks`
  const held = await branchHolds(ctx, task, branch, head)
  if (held === true) return null
  return held === false
    ? `${branch} no longer holds the commit you approved (${head.slice(0, 7)})`
    : `Git could not tell whether ${branch} still holds the commit you approved`
}

async function pushStep(
  ctx: Ctx,
  task: Task,
  subject: Subject,
  target: PushTarget,
  input: PublishInput,
): Promise<Result<StepResult>> {
  const problem = await pushProblem(ctx, task, subject)
  const commit = subject.head.slice(0, 7)
  if (problem !== null) return ok({ done: false, why: problem, state: "Nothing was pushed." })
  const branch = subject.branch as string
  const change = { commit: subject.head, branch }
  const { pictures } = await textToSend(ctx, task, said(input.body), change, target)
  const { id } = target
  const sent = await pushShown(ctx, task.repoRoot, { ...change, to: id, beside: pictures })
  if (sent.moved !== null) return ok(elsewhere("push", sent.moved))
  const { pushed } = sent
  if (pushed.code !== 0)
    return ok({
      done: false,
      why: `The push of ${branch} failed`,
      state: `Commit ${commit} is on ${branch} on this computer. Trying again pushes it; nothing is committed twice.${pictures === null ? "" : ` ${WITHOUT}`}`,
      output: pushed.said,
    })
  // A commit is no branch to track: follow the remote as `-u` would. Never fails the push.
  await personGit(ctx, task.repoRoot, ["branch", `--set-upstream-to=origin/${branch}`, branch])
  await notePushed(ctx, task, { commit: subject.head, to: id })
  // On a host where the App opens nothing itself, a request kept by its address holds the change now.
  const kept = await readPullRequestRecord(ctx, task)
  const itsOwn = kept?.state === "open" && kept.branch === branch
  const note =
    itsOwn && (await openedByHand(ctx, task)) !== null
      ? await settlePublication(ctx, task, kept.url)
      : null
  return ok({ done: true, branch, commit: subject.head, ...(note === null ? {} : { note }) })
}

const STEPS: Record<
  PublishStep,
  (
    ctx: Ctx,
    task: Task,
    subject: Subject,
    target: PushTarget,
    input: PublishInput,
  ) => Promise<Result<StepResult>>
> = { commit: commitStep, push: pushStep, create: createStep }

export const publishStepOf = (word: unknown): PublishStep | null =>
  word === "commit" || word === "push" || word === "create" ? word : null

/**
 * Whether this is what the sheet showed: the same change, or the commit this click just made of it, on
 * the branch it asked for.
 */
const isSeen = (subject: Subject, input: PublishInput) =>
  revisionOf(subject) === said(input.revision) ||
  (uncommitted(subject).length === 0 &&
    subject.head === said(input.commit) &&
    ["", subject.branch].includes(said(input.branch)))

/** Why the step is not taken: the change or its destination is not what the person saw. */
function unseen(
  step: PublishStep,
  subject: Subject,
  target: PushTarget,
  input: PublishInput,
): Stopped | null {
  if (!isSeen(subject, input))
    return {
      done: false,
      why: "The change moved since this sheet was opened",
      state: `${NOT_YET[step]} Look at the change again.`,
      review: true,
    }
  return target.id === said(input.to) ? null : elsewhere(step, target)
}

/**
 * Take one step on the person's click. Steps of one task never overlap. A step finds what an earlier
 * try already did: a commit that was made is never made again.
 */
export async function publishStep(
  served: Ctx,
  task: Task,
  step: PublishStep,
  input: PublishInput,
): Promise<Result<StepResult>> {
  const ctx = askingGit(served)
  await ctx.fs.mkdir(task.runtimeDir)
  const take = async (): Promise<Result<StepResult>> => {
    const found = await subjectOf(ctx, task)
    if (!found.ok) return found
    const target = await pushTarget(ctx, task.repoRoot)
    const stopped = unseen(step, found.data, target, input)
    return stopped === null ? STEPS[step](ctx, task, found.data, target, input) : ok(stopped)
  }
  // A second click while hooks still run is told so instead of waiting for them.
  return ctx.fs
    .withLock(join(task.runtimeDir, "ship-choice.lock"), take, { waitMs: 500 })
    .finally(() => forgetGit(served))
}
