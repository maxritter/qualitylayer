// The three steps the Create pull request sheet takes one after the other (commit, push, create), each
// only on the person's click and each safe to take again: what an earlier try did is found, never redone.

import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { createForgePullRequest } from "../factory-runtime/forge-adapter.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { recordSliceCommit } from "../git/build-start.ts"
import { patchReadme, type Task } from "../task/store.ts"
import { readShipRecord, writeShipRecord } from "./choice.ts"
import { type Committed, commitApproved, type Stopped } from "./commit-approved.ts"
import { isAncestor } from "./landing-git.ts"
import { updateRecord } from "./landing-record.ts"
import { askingGit, forgetGit, personGit } from "./person-git.ts"
import { readPullRequestRecord } from "./pr-record.ts"
import { settlePublication } from "./publish-gate.ts"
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
import { pullRequestOf, remember } from "./pull-request.ts"
import { branchHolds } from "./pull-request-commands.ts"
import { nothingToPush, openRequest, type RequestInput } from "./pull-request-open.ts"
import {
  branchThere,
  forgetPushed,
  goesNow,
  notePushed,
  type PushTarget,
  pushShown,
  pushTarget,
  shown,
} from "./push-target.ts"

export type PublishInput = {
  revision?: unknown
  /** The destination the sheet showed. */
  to?: unknown
  /** The commit an earlier step of the same click made: the revision the sheet showed is before it. */
  commit?: unknown
  message?: unknown
  branch?: unknown
  title?: unknown
  body?: unknown
  draft?: unknown
  base?: unknown
  reviewers?: unknown
}

export type PublishStep = "commit" | "push" | "create"
export type StepDone =
  | Committed
  | { done: true; branch: string; commit: string }
  | { done: true; url: string | null; number: number | null; existing?: true; note?: string }
export type StepResult = StepDone | Stopped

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
  await recordSliceCommit(ctx, task, made.commit).catch(() => undefined)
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
  if (blocked) return ok({ done: false, state: "Nothing was committed or pushed.", ...blocked })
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
  { id }: PushTarget,
): Promise<Result<StepResult>> {
  const problem = await pushProblem(ctx, task, subject)
  const commit = subject.head.slice(0, 7)
  if (problem !== null) return ok({ done: false, why: problem, state: "Nothing was pushed." })
  const branch = subject.branch as string
  const sent = await pushShown(ctx, task.repoRoot, { commit: subject.head, branch, to: id })
  if (sent.moved !== null) return ok(elsewhere("push", sent.moved))
  const { pushed } = sent
  if (pushed.code !== 0)
    return ok({
      done: false,
      why: `The push of ${branch} failed`,
      state: `Commit ${commit} is on ${branch} on this computer. Trying again pushes it; nothing is committed twice.`,
      output: pushed.said,
    })
  // A commit is no branch to track: follow the remote as `-u` would. Never fails the push.
  await personGit(ctx, task.repoRoot, ["branch", `--set-upstream-to=origin/${branch}`, branch])
  await notePushed(ctx, task, { commit: subject.head, to: id })
  return ok({ done: true, branch, commit: subject.head })
}

const notOpened = (subject: Subject, why: string, output?: string): Result<StepResult> =>
  ok({
    done: false,
    why,
    state: `${subject.branch} is pushed. Trying again creates the pull request.`,
    ...(output ? { output } : {}),
  })

/**
 * Why the branch the request would be opened from does not show the approved commit, asked of that
 * repository itself: a push of ours says nothing about what others did to the branch since.
 */
async function notThere(
  ctx: Ctx,
  task: Task,
  subject: Subject,
  { source }: PushTarget,
  branch: string,
): Promise<Stopped | null> {
  if (source === undefined) return null
  const there = await branchThere(ctx, task.repoRoot, source, branch)
  const stop = (why: string, state: string, output?: string): Stopped => ({
    done: false,
    why,
    state: `${NOT_YET.create} ${state}`,
    ...(output ? { output } : {}),
  })
  if ("failed" in there)
    return stop(`Git could not read ${branch} on ${shown(source)}`, "Try again.", there.failed)
  if (there.commit === subject.head) return null
  await forgetPushed(ctx, task)
  if (there.commit === null)
    return stop(`${branch} is not on ${shown(source)} any more`, "Trying again pushes it first.")
  return stop(
    `${branch} on ${shown(source)} is at another commit (${there.commit.slice(0, 7)}) than the one you approved`,
    "Pull that commit and look at it here, or take it off the branch there. Then try again.",
  )
}

/**
 * Why an open request is not what was approved: it shows a commit the approved one does not hold. An
 * earlier commit of the branch is GitHub still catching up with the push.
 */
async function showsOther(ctx: Ctx, task: Task, subject: Subject, url: string) {
  const record = await readPullRequestRecord(ctx, task)
  if (record === null || record.url !== url || record.head === "") return null
  if (record.head === subject.head) return null
  if (await isAncestor(ctx, task.repoRoot, record.head, subject.head)) return null
  return `The pull request shows another commit (${record.head.slice(0, 7)}) than the one you approved`
}

type Opened = { url: string | null; number: number | null; existing?: true; note?: string }

/** The request is open: a factory stage that waited for it goes on. */
async function opened(ctx: Ctx, task: Task, request: Opened): Promise<Result<StepResult>> {
  const unsettled = await settlePublication(ctx, task, request.url)
  return ok({ done: true, ...request, ...(unsettled === null ? {} : { note: unsettled }) })
}

/**
 * The open request an earlier click created from this branch, also one GitHub could not show since:
 * another press never creates a second one, whatever target it names. Null when there is none.
 */
async function createdBefore(ctx: Ctx, task: Task, branch: string): Promise<Opened | null> {
  const kept = await readPullRequestRecord(ctx, task)
  const ship = await readShipRecord(ctx, task)
  const mine =
    kept === null
      ? ship?.state === "open" && ship.url === undefined && ship.branch === branch
      : kept.state === "open" && ["", branch].includes(kept.branch)
  if (!mine) return null
  const seen = await pullRequestOf(ctx, task, true, branch).catch(() => null)
  if (seen?.state === "merged" || seen?.state === "closed") return null
  return { url: seen?.url ?? kept?.url ?? null, number: seen?.number ?? null, existing: true }
}

/** Create the request and keep that it exists, before anything reads it back. */
async function createOnGitHub(
  ctx: Ctx,
  task: Task,
  branch: string,
  input: RequestInput,
): Promise<Result<Opened>> {
  const made = await openRequest(ctx, task, input)
  if (!made.ok) return made
  const { url, existing, note } = made.data
  if (url !== null) await remember(ctx, task, url)
  await writeShipRecord(ctx, task, {
    choice: "pull-request",
    state: "open",
    ...(url === null ? { branch } : { url }),
  })
  // Reads it back for the page and posts the comments left open at the approval as notes. When GitHub
  // does not show it yet, the task's page and the pull request poll read it again.
  const seen = await pullRequestOf(ctx, task, true, branch).catch(() => null)
  return ok({
    url: url ?? seen?.url ?? null,
    number: seen?.number ?? null,
    ...(existing ? { existing: true as const } : {}),
    ...(note === undefined ? {} : { note }),
  })
}

async function createStep(
  ctx: Ctx,
  task: Task,
  subject: Subject,
  target: PushTarget,
  input: PublishInput,
): Promise<Result<StepResult>> {
  const title = said(input.title)
  const body = said(input.body)
  const base = said(input.base).replace(/^refs\/heads\//, "")
  const branch = subject.branch
  if (title === "" || body === "")
    return refuse("The pull request needs a title and a description.")
  if (base === "" || base.startsWith("-") || base === branch || branch === null)
    return refuse("Choose another target branch.")
  if (uncommitted(subject).length > 0) return refuse("The change is not committed yet.")
  const reviewers = Array.isArray(input.reviewers)
    ? input.reviewers.map(said).filter((name) => name !== "" && !name.startsWith("-"))
    : []
  const moved = await notThere(ctx, task, subject, target, branch)
  if (moved !== null) return ok(moved)
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  const draft = input.draft === true
  if (run?.pinnedSpec.pr?.forge === "bitbucket") {
    const made = await createForgePullRequest(ctx, {
      repoRoot: task.repoRoot,
      forge: "bitbucket",
      baseBranch: base,
      headBranch: branch,
      approvedHeadSha: subject.head,
      title,
      body,
      draft,
      reviewers,
    })
    if (!made.ok) return notOpened(subject, "Bitbucket did not create it", made.message)
    return opened(ctx, task, { url: made.url, number: made.number })
  }
  const before = await createdBefore(ctx, task, branch)
  const made =
    before !== null
      ? ok(before)
      : await createOnGitHub(ctx, task, branch, {
          title,
          body,
          branch: target.headOf(branch),
          base,
          draft,
          reviewers,
          repository: `${target.request.host}/${target.request.project}`,
        })
  if (!made.ok) return notOpened(subject, "GitHub did not create it", made.error.message)
  const { url } = made.data
  const other = url === null ? null : await showsOther(ctx, task, subject, url)
  if (other !== null)
    return ok({ done: false, why: other, state: `It is open at ${url}. Look at it there.` })
  return opened(ctx, task, made.data)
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

const NOT_YET: Record<PublishStep, string> = {
  commit: "Nothing was committed or pushed.",
  push: "Nothing was pushed.",
  create: "No pull request was created.",
}

const elsewhere = (step: PublishStep, target: PushTarget): Stopped => ({
  done: false,
  why: "The place this goes to changed since the sheet was opened",
  state: `${NOT_YET[step]} ${goesNow(target)} Try again if that is right.`,
})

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
