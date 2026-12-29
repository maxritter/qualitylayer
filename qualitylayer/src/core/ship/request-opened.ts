// A request somebody opened on its host themselves, by hand or with a tool of their own: the task keeps
// its address and shows it. Git says which commit its branch is at; the host itself is asked nothing.

import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { requestAddress, requestNumber } from "../integrations/review-destination.ts"
import type { Task } from "../task/store.ts"
import { writeShipRecord } from "./choice.ts"
import { askingGit } from "./person-git.ts"
import { thereWords } from "./publish-choices.ts"
import { settlePublication } from "./publish-gate.ts"
import { refuse, subjectOf, uncommitted } from "./publish-subject.ts"
import { remember } from "./pull-request.ts"
import { branchAt, pushTarget } from "./push-target.ts"

export type Kept = { url: string; number: number | null; note?: string }

async function keep(ctx: Ctx, task: Task, address: string): Promise<Result<Kept>> {
  const found = await subjectOf(ctx, task)
  if (!found.ok) return found
  const { branch, head } = found.data
  const target = await pushTarget(ctx, task.repoRoot)
  const { host, project } = target.request
  const url = requestAddress(target.request, address)
  if (url === null)
    return refuse(
      host === ""
        ? "This repository's remote is not a website, so it has no address to keep."
        : `That is not the https address of a pull request in ${host}/${project}, this task's repository. Nothing was kept.`,
    )
  if (uncommitted(found.data).length > 0 || branch === null)
    return refuse(
      "The approved files are in no commit yet, so that request cannot show them. Nothing was kept: run `ship create` without --opened first.",
    )
  const there = await branchAt(ctx, task.repoRoot, target, branch, head)
  const at = "commit" in there ? there.commit : null
  await remember(ctx, task, url, { branch, ...(at === null ? {} : { head: at }) })
  await writeShipRecord(ctx, task, { choice: "pull-request", state: "open", url })
  // Only a request that shows the approved commit is what a factory's stage waits for.
  const note =
    at === head
      ? await settlePublication(ctx, task, url)
      : (thereWords(there, branch, host) ?? `${branch} is not on ${host}.`)
  return ok({ url, number: requestNumber(url), ...(note === null ? {} : { note }) })
}

export const keepOpened = (served: Ctx, task: Task, address: string): Promise<Result<Kept>> =>
  served.fs.withLock(
    join(task.runtimeDir, "ship-choice.lock"),
    () => keep(askingGit(served), task, address),
    { waitMs: 500 },
  )
