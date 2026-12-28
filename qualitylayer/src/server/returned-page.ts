// A page this task shared comes back changed: it takes the place of the task's own page, written like a
// page the person changed by hand, and the agent that draws it is told what is different. Nothing is
// approved by it.

import { pageLock } from "../core/artifact/page-lock.ts"
import { mutateArtifact, readArtifactSource } from "../core/artifact/workspace.ts"
import { folderDoc } from "../core/docs/names.ts"
import type { RepoRef } from "../core/paths.ts"
import { arriving } from "../core/share/arrival.ts"
import { type Bundle, textOf } from "../core/share/bundle.ts"
import { onForeignPage } from "../core/share/foreign.ts"
import { relationOf } from "../core/share/lineage.ts"
import { putDesigns } from "../core/share/plan-designs.ts"
import { type SharedPage, saveSharedPage, sharedPage } from "../core/share/records.ts"
import { shareRefused } from "../core/share/refusal.ts"
import { changedDesigns, NOT_LISTED, returnedRemark } from "../core/share/returned.ts"
import type { OpenedShare } from "../core/share/types.ts"
import { byHand } from "../core/stop/hand-edit.ts"
import { readStopPage, type StopPageFile } from "../core/stop/page.ts"
import { approvedByPerson } from "../core/task/adoption.ts"
import { isArchived } from "../core/task/archive.ts"
import { isTerminal } from "../core/task/store.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"
import { savePageReturned } from "./api-comments-stop.ts"
import { locate } from "./api-locate.ts"
import { taskHome } from "./artifacts-list.ts"
import { currentVersion, holdsStill, type ShareTarget } from "./share-page.ts"
import { targetOfStop } from "./share-target.ts"

export type StopTarget = Extract<ShareTarget, { stop: unknown }>

/** Whether a page holds more than it did when it was shared or opened. */
export async function changedSince(
  ctx: Ctx,
  target: ShareTarget,
  record: SharedPage,
): Promise<boolean> {
  const content = record.opened ?? record.content
  if (content === "") return false
  const now = await currentVersion(ctx, target).catch(() => null)
  return now?.ok === true && !holdsStill(now.data, content)
}

async function lockedWhy(ctx: Ctx, { stop: { task, kind } }: StopTarget, page: StopPageFile) {
  if (isTerminal(task.stage) || (await isArchived(ctx, task))) return "That task is closed."
  if ((await pageLock(ctx, taskHome(task), page.file)) === null) return null
  return kind === "plan" ? "That Plan is approved already." : "That page is decided already."
}

/** The page here that takes `bundle` as its next version, or in a sentence why none does. */
export async function pageFor(
  ctx: Ctx,
  target: StopTarget,
  record: SharedPage,
  bundle: Bundle,
): Promise<{ page: StopPageFile } | { why?: string }> {
  const { task, stop, kind } = target.stop
  const page = await readStopPage(ctx, task, stop.id)
  if (page === null || bundle.files.length !== 1) return { why: "It has no page to put this in." }
  if (kind === "review") return {}
  const locked = await lockedWhy(ctx, target, page)
  if (locked !== null) return { why: locked }
  const relation = relationOf(bundle.lineage, record.lineage)
  if (relation === "newer") return { page }
  return relation === "other" ? { why: "Another version was shared from it since." } : {}
}

const refused = (why = "The page here is not an earlier version of this one.") =>
  shareRefused("refused", `${why} Open it as a separate copy instead.`)

async function replacePage(
  ctx: Ctx,
  { stop: { task } }: StopTarget,
  { file }: StopPageFile,
  html: string,
): Promise<Result<string>> {
  const home = taskHome(task)
  const before = await readArtifactSource(ctx, home, file)
  if (!before.ok) return before
  const written = await byHand(ctx, home, file, () =>
    mutateArtifact(ctx, home, file, { action: "write", expected: before.data.revision, html }),
  )
  return written.ok ? ok(before.data.html) : written
}

/** Puts a returned page in the place of the task's own, and tells its agent what changed. */
export async function openReturned(
  ctx: Ctx,
  repo: RepoRef,
  bundle: Bundle,
  over: { task: string; page: string },
): Promise<Result<OpenedShare>> {
  const shared = await pageShared(ctx, repo, bundle, over)
  if (!shared.ok) return shared
  const { target, record } = shared.data
  const found = await pageFor(ctx, target, record, bundle)
  return "page" in found
    ? putInPlace(ctx, repo, { target, page: found.page, record }, bundle)
    : refused(found.why)
}

/** The task's page this project shared under the same history. */
async function pageShared(
  ctx: Ctx,
  repo: RepoRef,
  { lineage }: Bundle,
  { task: id, page }: { task: string; page: string },
): Promise<Result<{ target: StopTarget; record: SharedPage }>> {
  const task = await locate(ctx, id)
  if (!task.ok) return task
  if (task.data.task.repoId !== repo.id) return refused()
  const target = await targetOfStop(ctx, task.data.task, page)
  if (!target.ok) return target
  const record = await sharedPage(ctx, repo.id, target.data.page)
  return record?.lineage.id === lineage.id && "stop" in target.data
    ? ok({ target: target.data, record })
    : refused()
}

async function putInPlace(
  ctx: Ctx,
  repo: RepoRef,
  { target, page, record }: { target: StopTarget; page: StopPageFile; record: SharedPage },
  bundle: Bundle,
): Promise<Result<OpenedShare>> {
  const { task, stop } = target.stop
  const mine = await currentVersion(ctx, target)
  if (!mine.ok) return mine
  const { gathered } = mine.data
  const changedHere = await changedSince(ctx, target, record)
  const designs = await putDesigns(ctx, repo, task, {
    ...bundle,
    designs: changedDesigns(gathered, bundle),
  })
  if (!designs.ok) return designs
  const [came] = bundle.files
  const html = await onForeignPage("source", came === undefined ? "" : textOf(came))
  const before = html.ok
    ? await arriving(
        ctx,
        { repoId: target.repoId, page: target.page },
        { title: bundle.title, comments: bundle.comments },
        () => replacePage(ctx, target, page, html.data),
      )
    : html
  if (!before.ok) {
    await designs.data.undo()
    return before
  }
  if (stop.surface === "plan") await approvedByPerson(ctx, task)
  await rememberReturned(ctx, target, bundle)
  const { designs: here, documents } = gathered
  const said = await onForeignPage(
    "returned",
    { mine: { designs: here, documents }, page: before.data },
    bundle,
    designs.data.files,
  )
  // The page is in place: where its changes cannot be listed, its agent hears that much.
  const words = said.ok ? said.data : NOT_LISTED
  if (words !== "")
    await savePageReturned(
      ctx,
      task,
      { stop, file: page.file },
      {
        remark: returnedRemark(bundle.lineage.round, {
          changedHere,
          ...(stop.surface === "plan" ? { document: folderDoc("plan") } : {}),
        }),
        from_someone_else: words,
      },
    )
  return ok({
    ...{ kind: "task", project: repo.id, task: `${repo.id}~${task.slug}`, title: task.title },
    replaced: true,
  })
}

/** The page is their version now; what this task shares next is the one after it. */
async function rememberReturned(
  ctx: Ctx,
  target: StopTarget,
  { title, lineage, comments }: Bundle,
): Promise<void> {
  const now = await currentVersion(ctx, target)
  const at = ctx.clock.now()
  await saveSharedPage(ctx, target.repoId, {
    ...{ page: target.page, title, at, lineage, content: "" },
    ...(now.ok ? { opened: now.data.content } : {}),
    received: { at, comments },
  })
}
