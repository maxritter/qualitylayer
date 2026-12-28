// The last step of the Create pull request sheet (publish.ts): the request opened from the pushed
// branch. One an earlier try opened is found, never opened again.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { createForgePullRequest } from "../factory-runtime/forge-adapter.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import type { Task } from "../task/store.ts"
import { readShipRecord, writeShipRecord } from "./choice.ts"
import type { Stopped } from "./commit-stopped.ts"
import { isAncestor } from "./landing-git.ts"
import { textToSend, WITHOUT } from "./pr-pictures.ts"
import { readPullRequestRecord } from "./pr-record.ts"
import { settlePublication } from "./publish-gate.ts"
import { NOT_YET, type PublishInput, type StepResult } from "./publish-step.ts"
import { refuse, type Subject, said, uncommitted } from "./publish-subject.ts"
import { pullRequestOf, remember } from "./pull-request.ts"
import { openRequest, type RequestInput } from "./pull-request-open.ts"
import {
  branchThere,
  forgetPushed,
  goesNow,
  type PushTarget,
  pushShown,
  shown,
} from "./push-target.ts"

/** The text with its pictures, which the push of this click or an earlier one has sent; else they go now. */
async function withPictures(
  ctx: Ctx,
  task: Task,
  subject: Subject,
  target: PushTarget,
  { body, branch }: Asked,
): Promise<{ body: string } | { failed: string }> {
  const change = { commit: subject.head, branch }
  const text = await textToSend(ctx, task, body, change, target)
  const { pictures } = text
  if (pictures === null || target.source === undefined) return text
  const there = await branchThere(ctx, task.repoRoot, target.source, pictures.branch)
  if ("commit" in there && there.commit === pictures.commit) return text
  const sent = await pushShown(ctx, task.repoRoot, { ...pictures, to: target.id })
  if (sent.moved !== null) return { failed: goesNow(sent.moved) }
  return sent.pushed.code === 0 ? text : { failed: sent.pushed.said }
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

type Asked = Required<Pick<RequestInput, "title" | "body" | "base" | "draft" | "reviewers">> & {
  /** The branch the request is opened from, without the owner of a fork. */
  branch: string
}

/** What the sheet asks to open, or why no request can be opened as it says. */
function askedOf(subject: Subject, input: PublishInput): Result<Asked> {
  const title = said(input.title)
  const body = said(input.body)
  const base = said(input.base).replace(/^refs\/heads\//, "")
  const { branch } = subject
  if (title === "" || body === "")
    return refuse("The pull request needs a title and a description.")
  if (base === "" || base.startsWith("-") || base === branch || branch === null)
    return refuse("Choose another target branch.")
  if (uncommitted(subject).length > 0) return refuse("The change is not committed yet.")
  const reviewers = Array.isArray(input.reviewers)
    ? input.reviewers.map(said).filter((name) => name !== "" && !name.startsWith("-"))
    : []
  return ok({ title, body, base, branch, draft: input.draft === true, reviewers })
}

async function openOnBitbucket(
  ctx: Ctx,
  task: Task,
  subject: Subject,
  { base, branch, ...text }: Asked,
): Promise<Result<StepResult>> {
  const made = await createForgePullRequest(ctx, {
    repoRoot: task.repoRoot,
    forge: "bitbucket",
    baseBranch: base,
    headBranch: branch,
    approvedHeadSha: subject.head,
    ...text,
  })
  if (!made.ok) return notOpened(subject, "Bitbucket did not create it", made.message)
  return opened(ctx, task, { url: made.url, number: made.number })
}

async function openOnGitHub(
  ctx: Ctx,
  task: Task,
  subject: Subject,
  target: PushTarget,
  asked: Asked,
): Promise<Result<StepResult>> {
  const before = await createdBefore(ctx, task, asked.branch)
  const made =
    before !== null
      ? ok(before)
      : await createOnGitHub(ctx, task, asked.branch, {
          ...asked,
          branch: target.headOf(asked.branch),
          repository: `${target.request.host}/${target.request.project}`,
        })
  if (!made.ok) return notOpened(subject, "GitHub did not create it", made.error.message)
  const { url } = made.data
  const other = url === null ? null : await showsOther(ctx, task, subject, url)
  if (other !== null)
    return ok({ done: false, why: other, state: `It is open at ${url}. Look at it there.` })
  return opened(ctx, task, made.data)
}

export async function createStep(
  ctx: Ctx,
  task: Task,
  subject: Subject,
  target: PushTarget,
  input: PublishInput,
): Promise<Result<StepResult>> {
  const asked = askedOf(subject, input)
  if (!asked.ok) return asked
  const moved = await notThere(ctx, task, subject, target, asked.data.branch)
  if (moved !== null) return ok(moved)
  const text = await withPictures(ctx, task, subject, target, asked.data)
  if ("failed" in text)
    return ok({
      done: false,
      why: "The screenshots could not be pushed",
      state: `${subject.branch} is pushed. ${NOT_YET.create} ${WITHOUT}`,
      output: text.failed,
    })
  const request = { ...asked.data, body: text.body }
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  return run?.pinnedSpec.pr?.forge === "bitbucket"
    ? openOnBitbucket(ctx, task, subject, request)
    : openOnGitHub(ctx, task, subject, target, request)
}
