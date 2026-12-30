// A request somebody opened on its host themselves, by hand or with a tool of their own: the task keeps
// its address and shows it, before the final approval too, which it never stands for. Git says which
// commit its branch is at; the host itself is asked nothing.

import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { currentBranch, headSha } from "../git/repo.ts"
import { requestAddress, requestNumber } from "../integrations/review-destination.ts"
import type { Task } from "../task/store.ts"
import { writeShipRecord } from "./choice.ts"
import { askingGit } from "./person-git.ts"
import { thereWords } from "./publish-choices.ts"
import { settlePublication } from "./publish-gate.ts"
import { refuse, type Subject, subjectOf, uncommitted } from "./publish-subject.ts"
import { remember } from "./pull-request.ts"
import { branchAt, pushTarget, type There } from "./push-target.ts"

export type Kept = { url: string; number: number | null; note?: string }

const beingBuilt = ({ stage }: Task) => stage === "implement" || stage === "verify"

/** What was approved; null while the change is still built and checked. */
async function approvedSubject(ctx: Ctx, task: Task): Promise<Result<Subject | null>> {
  const found = await subjectOf(ctx, task)
  if (found.ok || task.stage === "shipped") return found
  return beingBuilt(task)
    ? ok(null)
    : refuse("A task keeps a pull request once its Plan is approved. Nothing was kept.")
}

/** What the request does not show of the approved change; null once a factory's stage goes on with it. */
async function lacks(ctx: Ctx, task: Task, subject: Subject, { url, there, host }: Seen) {
  if (uncommitted(subject).length > 0)
    return "The approved files are in no commit yet, so the request does not show them. Commit them to its branch when the person asks."
  const { branch, head } = subject
  // Only a request that shows the approved commit is what a factory's stage waits for.
  if (there !== null && "commit" in there && there.commit === head)
    return settlePublication(ctx, task, url)
  return (
    (there && thereWords(there, branch ?? "", host)) ??
    `${branch ?? "Its branch"} is not on ${host}.`
  )
}

type Seen = { url: string; there: There | null; host: string }

async function keep(ctx: Ctx, task: Task, address: string): Promise<Result<Kept>> {
  const found = await approvedSubject(ctx, task)
  if (!found.ok) return found
  const subject = found.data
  const branch = subject ? subject.branch : await currentBranch(ctx, task.repoRoot)
  const head = subject ? subject.head : await headSha(ctx, task.repoRoot)
  const target = await pushTarget(ctx, task.repoRoot)
  const { host, project } = target.request
  const url = requestAddress(target.request, address)
  if (url === null)
    return refuse(
      host === ""
        ? "This repository's remote is not a website, so it has no address to keep."
        : `That is not the https address of a pull request in ${host}/${project}, this task's repository. Nothing was kept.`,
    )
  const there =
    branch === null || head === null
      ? null
      : await branchAt(ctx, task.repoRoot, target, branch, head)
  const at = there !== null && "commit" in there ? there.commit : null
  await remember(ctx, task, url, {
    ...(branch === null ? {} : { branch }),
    ...(at === null ? {} : { head: at }),
  })
  // How the change ships is the final approval's to say; it finds the address then.
  if (subject === null) return ok({ url, number: requestNumber(url) })
  await writeShipRecord(ctx, task, { choice: "pull-request", state: "open", url })
  const note = await lacks(ctx, task, subject, { url, there, host })
  return ok({ url, number: requestNumber(url), ...(note === null ? {} : { note }) })
}

export const keepOpened = (served: Ctx, task: Task, address: string): Promise<Result<Kept>> =>
  served.fs.withLock(
    join(task.runtimeDir, "ship-choice.lock"),
    () => keep(askingGit(served), task, address),
    { waitMs: 500 },
  )
