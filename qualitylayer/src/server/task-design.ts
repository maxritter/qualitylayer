// A task that builds from a page someone shared: the page is checked before there is a task, then kept
// as an artifact of the task's own, with its variations, notes and comments.

import type { RepoRef } from "../core/paths.ts"
import { sha256 } from "../core/share/digest.ts"
import { type OpenedPage, openAsNew } from "../core/share/open-artifact.ts"
import { shareRefused } from "../core/share/refusal.ts"
import {
  designRequest,
  readTaskDesign,
  saveTaskDesign,
  type TaskDesign,
} from "../core/share/task-design.ts"
import { approvedByPerson } from "../core/task/adoption.ts"
import { startTask } from "../core/task/startup.ts"
import { type Task, taskTitle } from "../core/task/store.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"
import { taskHome } from "./artifacts-list.ts"
import { isSharedDesign, pageOfShare, type ReadShare, readShared, titleOf } from "./open-shared.ts"
import { rememberOpened } from "./open-shared-page.ts"
import { targetOfFile } from "./share-target.ts"
import { taskIdOf } from "./shared-copies.ts"

/** A page that was read and can start a task. */
export type SharedStart = {
  read: ReadShare
  page: OpenedPage
  about: Pick<TaskDesign, "title" | "kind" | "design" | "sha256">
}

/** Reads the page a task is to build from. Nothing is written. */
export async function readStart(html: string): Promise<Result<SharedStart>> {
  const read = await readShared(html)
  if (!read.ok) return read
  const { bundle } = read.data
  if (bundle?.kind === "plan")
    return shareRefused(
      "refused",
      "This is a shared Plan. Start from it as a plan: qualitylayer task start --from-plan <file>.",
    )
  const page = pageOfShare(read.data)
  if (!page.ok) return page
  const about = {
    title: titleOf(read.data),
    kind: bundle?.kind ?? ("page" as const),
    ...(bundle !== null && isSharedDesign(bundle) ? { design: true as const } : {}),
    sha256: sha256(html),
  }
  return ok({ read: read.data, page: page.data, about })
}

/** Keeps the page in the task it starts, once. The person approves the Plan themselves, as with a shared plan. */
async function keepInTask(ctx: Ctx, task: Task, start: SharedStart): Promise<Result<Task>> {
  if ((await readTaskDesign(ctx, task)) === null) {
    const at = { home: taskHome(task), repoId: task.repoId, id: taskIdOf(task) }
    const lineage = start.read.bundle?.lineage
    const opened = await openAsNew(ctx, at, { page: start.page, lineage })
    if (!opened.ok) return opened
    const { file } = opened.data
    const target = await targetOfFile(ctx, "task", taskIdOf(task), file)
    if (!target.ok) return target
    await rememberOpened(ctx, target.data, {
      ...{ title: start.about.title, bundle: start.read.bundle },
    })
    await saveTaskDesign(ctx, task, { file, ...start.about })
  }
  return ok(await approvedByPerson(ctx, task))
}

/** Starts a task from the person's words and a page someone shared with them. */
export async function startFromDesign(
  ctx: Ctx,
  repo: RepoRef,
  { words, start }: { words: string; start: SharedStart },
  options: Parameters<typeof startTask>[3] = {},
): ReturnType<typeof startTask> {
  const named = options.title ?? (words.trim() === "" ? start.about.title : taskTitle(words))
  const started = await startTask(ctx, repo, designRequest(words, start.about), {
    ...options,
    title: named,
  })
  if (!started.ok) return started
  const kept = await keepInTask(ctx, started.data.task, start)
  return kept.ok ? ok({ ...started.data, task: kept.data }) : kept
}
