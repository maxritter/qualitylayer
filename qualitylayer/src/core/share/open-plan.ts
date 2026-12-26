// A shared plan becomes a task at Plan: its page (or its text) is the original the planner maps, its
// designs and text stand beside it, and nothing in it is approved.

import { join, resolve } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { TASK_ARTIFACTS } from "../artifact/format.ts"
import { excludeArtifacts } from "../artifact/store.ts"
import type { Answers } from "../config-values.ts"
import { exportName } from "../export/prepare.ts"
import { beforeBodyEnd } from "../export/theme-toggle.ts"
import type { RepoRef } from "../paths.ts"
import { stopPageName } from "../stop/names.ts"
import { escapeHtml } from "../stop/splice.ts"
import { planStop } from "../stop/stops.ts"
import {
  adoptExistingPlan,
  type OriginalSource,
  replaceSharedPlan,
  type SharedOriginal,
} from "../task/adoption.ts"
import type { Task } from "../task/store.ts"
import { type Bundle, PLAN_TEXT, textOf } from "./bundle.ts"
import { readBundle } from "./bundle-read.ts"
import { commentsText, placeWords } from "./comments.ts"
import { SHARE_PAGE_MAX_BYTES } from "./limits.ts"
import { saveSharedPage, taskPage } from "./records.ts"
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

/** `login.html` or `Login-Page.html` as a name a task's artifact can have. */
const designName = (path: string): string => {
  const name = exportName(path.replace(/\.html$/i, ""))
  return name.startsWith(stopPageName("")) ? `shared-${name}` : name
}

/** The plan as the task keeps it. */
export function sharedOriginal(bundle: Bundle): Result<SharedOriginal> {
  const [page] = bundle.files
  const plan = bundle.documents.find(({ path }) => path === PLAN_TEXT)
  const designs = bundle.designs.filter(({ path }) => path.toLowerCase().endsWith(".html"))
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
      ...designs.map((file) => ({ path: `designs/${file.path}`, text: textOf(file) })),
    ],
    lineage,
  })
}

/** Working copies of the designs among the task's own, where its page and its Plan can use them. */
async function copyDesigns(ctx: Ctx, repo: RepoRef, task: Task, bundle: Bundle): Promise<void> {
  for (const file of bundle.designs) {
    const path = join(task.dir, TASK_ARTIFACTS, `${designName(file.path)}.html`)
    if (await ctx.fs.exists(path)) continue
    await ctx.fs.mkdir(join(task.dir, TASK_ARTIFACTS))
    await ctx.fs.atomicWrite(path, textOf(file))
  }
  if (bundle.designs.length > 0) await excludeArtifacts(ctx, repo.commonDir, "task")
}

/** The task's own page, once it is shared, is the next version of the plan it came from. */
async function rememberPlan(ctx: Ctx, task: Task, { title, lineage, comments }: Bundle) {
  const stop = await planStop(ctx, task)
  const at = ctx.clock.now()
  await saveSharedPage(ctx, task.repoId, {
    page: taskPage(task.slug, stopPageName(stop?.id ?? "plan")),
    title,
    at,
    lineage,
    content: "",
    received: { at, comments },
  })
}

type PlanOptions = { type?: "feature" | "bugfix"; title?: string; answers?: Answers }
type Started = { task: Task; created: boolean }

async function startShared(
  ctx: Ctx,
  repo: RepoRef,
  bundle: Bundle,
  { type = bundle.type, title = bundle.title, answers }: PlanOptions,
): Promise<Result<Started>> {
  const source = sharedOriginal(bundle)
  if (!source.ok) return source
  const adopted = await adoptExistingPlan(ctx, repo, source.data, {
    title,
    ...(type ? { type } : {}),
    ...(answers ? { answers } : {}),
  })
  if (adopted.ok && adopted.data.created) {
    await copyDesigns(ctx, repo, adopted.data.task, bundle)
    await rememberPlan(ctx, adopted.data.task, bundle)
  }
  return adopted
}

export async function openAsPlan(
  ctx: Ctx,
  repo: RepoRef,
  bundle: Bundle,
  options: { answers?: Answers } = {},
): Promise<Result<Task>> {
  const started = await startShared(ctx, repo, bundle, options)
  return started.ok ? ok(started.data.task) : started
}

/** The plan in a file that Share made; null for any other file, which is the person's own plan. */
async function planInFile(ctx: Ctx, source: OriginalSource): Promise<Result<Bundle | null>> {
  if (source.kind !== "file" || !/\.html$/i.test(source.path) || !ctx.fs.readRegularFile)
    return ok(null)
  const path = resolve(ctx.env.cwd(), source.path)
  const bytes = await ctx.fs.readRegularFile(path, SHARE_PAGE_MAX_BYTES).catch(() => null)
  const read = bytes === null ? null : await readBundle(new TextDecoder().decode(bytes))
  if (read === null || (read.ok && read.data.bundle?.kind !== "plan")) return ok(null)
  return read.ok ? ok(read.data.bundle) : read
}

/** Starts a task from a plan: the person's own as it is, a shared one with all that came with it. */
export async function adoptPlan(
  ctx: Ctx,
  repo: RepoRef,
  source: OriginalSource,
  options: PlanOptions = {},
): Promise<Result<Started>> {
  const shared = await planInFile(ctx, source)
  if (!shared.ok) return shared
  return shared.data === null
    ? adoptExistingPlan(ctx, repo, source, options)
    : startShared(ctx, repo, shared.data, options)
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
  const replaced = await replaceSharedPlan(ctx, task, source.data)
  if (!replaced.ok) return replaced
  await copyDesigns(ctx, repo, task, bundle)
  await rememberPlan(ctx, task, bundle)
  return ok(task)
}
