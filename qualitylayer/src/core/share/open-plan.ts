// A shared plan becomes a task at Plan: its page (or its text) is the original the planner maps, its
// designs and text stand beside it, and nothing in it is approved.

import { resolve } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { beforeBodyEnd } from "../export/theme-toggle.ts"
import type { RepoRef } from "../paths.ts"
import { stopPageName } from "../stop/names.ts"
import { escapeHtml } from "../stop/splice.ts"
import { planStop } from "../stop/stops.ts"
import {
  type AdoptOptions,
  adoptExistingPlan,
  type OriginalSource,
  type SharedOriginal,
} from "../task/adoption.ts"
import { replaceSharedPlan, takesVersion } from "../task/adoption-version.ts"
import { outsideAgentSession } from "../task/binding.ts"
import type { Task } from "../task/store.ts"
import { type Bundle, contentDigest, PLAN_TEXT, textOf } from "./bundle.ts"
import { readBundle } from "./bundle-read.ts"
import { commentsText, placeWords } from "./comments.ts"
import { gatherStop, planRoots } from "./gather-stop.ts"
import { SHARE_PAGE_MAX_BYTES } from "./limits.ts"
import { planDesigns, putDesigns } from "./plan-designs.ts"
import { saveSharedPage, sharedPages, taskPage } from "./records.ts"
import { shareRefused } from "./refusal.ts"
import type { SharedComment } from "./types.ts"

const HEADING = "Comments that came with this plan"

/** The open comments at the end of the original: there the person reads them, and so does the planner. */
function pageWithComments(html: string, comments: readonly SharedComment[]): string {
  if (comments.length === 0) return html
  const items = comments.map((comment) => {
    const place = placeWords(comment)
    const words = escapeHtml(comment.remark).replaceAll("\n", "<br>")
    return `<li>${place ? `<strong>${escapeHtml(place)}</strong><br>` : ""}${words}</li>`
  })
  return beforeBodyEnd(
    html,
    `<section id="shared-comments"><h2>${HEADING}</h2><ul>${items.join("")}</ul></section>`,
  )
}

/** The plan as the task keeps it. */
export function sharedOriginal(bundle: Bundle): Result<SharedOriginal> {
  const [page] = bundle.files
  const plan = bundle.documents.find(({ path }) => path === PLAN_TEXT)
  const text = plan === undefined ? "" : textOf(plan)
  if (page === undefined && text.trim() === "")
    return shareRefused("damaged", "This page holds no plan. Open it as a page instead.")
  const { comments, lineage } = bundle
  const notes = comments.length === 0 ? "" : `\n## ${HEADING}\n\n${commentsText(comments)}\n`
  const original = page === undefined ? `${text}${notes}` : pageWithComments(textOf(page), comments)
  return ok({
    kind: "shared",
    name: page === undefined ? "original-plan.md" : "original-plan.html",
    bytes: new TextEncoder().encode(original),
    documents: [
      ...(page !== undefined && text.trim() !== "" ? [{ path: PLAN_TEXT, text }] : []),
      ...planDesigns(bundle).map((file) => ({ path: `designs/${file.path}`, text: textOf(file) })),
    ],
    lineage,
  })
}

/** The task's own page, once it is shared, is the next version of the plan it came from. */
async function rememberPlan(ctx: Ctx, task: Task, { title, lineage, comments }: Bundle) {
  const stop = await planStop(ctx, task)
  const at = ctx.clock.now()
  const now = stop && (await gatherStop(ctx, { task, stop, kind: "plan" }, planRoots(task)))
  await saveSharedPage(ctx, task.repoId, {
    page: taskPage(task.slug, stopPageName(stop?.id ?? "plan")),
    title,
    at,
    lineage,
    content: "",
    ...(now?.ok ? { opened: contentDigest(now.data) } : {}),
    received: { at, comments },
  })
}

type PlanOptions = AdoptOptions
type Started = { task: Task; created: boolean }

async function startShared(
  ctx: Ctx,
  repo: RepoRef,
  bundle: Bundle,
  { type = bundle.type, title = bundle.title, ...more }: PlanOptions,
): Promise<Result<Started>> {
  const source = sharedOriginal(bundle)
  if (!source.ok) return source
  const adopted = await adoptExistingPlan(ctx, repo, source.data, {
    title,
    ...(type ? { type } : {}),
    ...more,
  })
  if (adopted.ok && adopted.data.created) {
    // Whatever becomes of the working copies, the plan's own designs stand beside the original.
    await putDesigns(ctx, repo, adopted.data.task, bundle)
    await rememberPlan(ctx, adopted.data.task, bundle)
  }
  return adopted
}

export async function openAsPlan(
  ctx: Ctx,
  repo: RepoRef,
  bundle: Bundle,
  options: Pick<PlanOptions, "answers"> = {},
): Promise<Result<Task>> {
  const waits = outsideAgentSession(ctx.env) ? { script: true as const } : {}
  const started = await startShared(ctx, repo, bundle, { ...options, ...waits })
  return started.ok ? ok(started.data.task) : started
}

/** The page is one this project shared itself. */
const isOwnShare = async (ctx: Ctx, repo: RepoRef, { lineage }: Bundle): Promise<boolean> =>
  (await sharedPages(ctx, repo.id)).some(
    (page) => page.lineage.id === lineage.id && page.received === undefined,
  )

/** What Share put into a file; null for any other file, which is the person's own plan. */
async function sharedInFile(ctx: Ctx, source: OriginalSource): Promise<Result<Bundle | null>> {
  if (source.kind !== "file" || !/\.html$/i.test(source.path) || !ctx.fs.readRegularFile)
    return ok(null)
  const path = resolve(ctx.env.cwd(), source.path)
  const bytes = await ctx.fs.readRegularFile(path, SHARE_PAGE_MAX_BYTES).catch(() => null)
  const read = bytes === null ? null : await readBundle(new TextDecoder().decode(bytes))
  if (read === null) return ok(null)
  return read.ok ? ok(read.data.bundle) : read
}

/** Starts a task from a plan: the person's own as it is, a shared one with all that came with it. */
export async function adoptPlan(
  ctx: Ctx,
  repo: RepoRef,
  source: OriginalSource,
  options: PlanOptions = {},
): Promise<Result<Started>> {
  const read = await sharedInFile(ctx, source)
  if (!read.ok) return read
  const shared = read.data
  if (shared?.kind === "plan") return startShared(ctx, repo, shared, options)
  const theirs = shared !== null && !(await isOwnShare(ctx, repo, shared))
  const from = theirs && source.kind === "file" ? { ...source, foreign: true as const } : source
  return adoptExistingPlan(ctx, repo, from, options)
}

/** The next version of a shared plan, in the task that is still planning the earlier one. */
export async function openOverPlan(
  ctx: Ctx,
  repo: RepoRef,
  task: Task,
  bundle: Bundle,
): Promise<Result<Task>> {
  const source = sharedOriginal(bundle)
  if (!source.ok) return source
  const takes = await takesVersion(ctx, task, bundle.lineage)
  if (!takes.ok) return takes
  const designs = await putDesigns(ctx, repo, task, bundle)
  if (!designs.ok) return designs
  const replaced = await replaceSharedPlan(ctx, task, source.data)
  if (!replaced.ok) {
    await designs.data.undo()
    return replaced
  }
  await rememberPlan(ctx, task, bundle)
  return ok(task)
}
