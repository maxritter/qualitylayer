// The Plan step's fresh look at the page the person approves and at each artifact draft the Plan shows: one
// `artifact-check` helper each (a folder draft's pages together), with pictures at wide and phone width (two
// desktop widths for a desktop product) in both themes held against the Done means. Its report goes to `reviews/artifact-<draft>.md` with the planner's answer under each
// finding, and `plan draft` waits for every finding to be answered.

import { createHash } from "node:crypto"
import { basename, join } from "node:path"
import type { Ctx, ValidationError } from "../ctx.ts"
import { folderArtifactOf } from "./artifact/format.ts"
import { artifactsInPlan } from "./artifact/store.ts"
import {
  artifactReviewFile,
  offered,
  offeredPath,
  pictureFile,
  picturesDir,
  shotsOf,
} from "./artifact-check-handout.ts"
import { adoptCompletedReviews } from "./artifact-check-reuse.ts"
import { artifactCheckHelper, type Helper, salt } from "./briefs.ts"
import { designReviewOf } from "./config.ts"
import { sectionText } from "./docs/build-log.ts"
import { folderDoc, REVIEWS_DIR } from "./docs/names.ts"
import { doneMeansPath } from "./done-means.ts"
import { taskConfig } from "./factory/task-settings.ts"
import { isSketch } from "./review-modes.ts"
import { smallRequested } from "./scaling.ts"
import { stopPageName } from "./stop/names.ts"
import { readStopPage } from "./stop/page.ts"
import { planStop, reservedPages } from "./stop/stops.ts"
import { reviewFindings } from "./task/items.ts"
import type { Task } from "./task/store.ts"

export {
  artifactOfCheck,
  artifactReviewFile,
  noteArtifactChecksOffered,
} from "./artifact-check-handout.ts"

/** What the reply tells the planner about one check handed out. */
export type ArtifactCheckHandle = { artifact: string; report: string; pictures: string[] }

const digest = (html: string) => createHash("sha256").update(html).digest("hex").slice(0, 24)

export type DueChecks = {
  helpers: Helper[]
  handles: ArtifactCheckHandle[]
  /** Each artifact's digest at hand-out, kept once the helpers are started. */
  seen: Record<string, string>
  /** The artifact each check's helper reads, by helper id: `helper result` files its report there. */
  ids: Record<string, string>
  /** Design review is off and the Plan shows a finished design that would have been checked. */
  off?: true
}
const designReviewMode = async (ctx: Ctx, task: Task) =>
  designReviewOf((await taskConfig(ctx, task)).designReview)

/** Whether the Plan's designs get a fresh check: UI task with design review on (and substantial in `auto`). */
const reviewsDesigns = async (ctx: Ctx, task: Task): Promise<boolean> => {
  const mode = task.ui ? await designReviewMode(ctx, task) : "off"
  return mode === "always" || (mode === "auto" && !smallRequested(task))
}

/** A wireframe (`artifact new --wire`): grey boxes for a bounded change to a screen that exists. */
export const isWireframe = (html: string): boolean => html.includes("A QualityLayer wireframe:")

type DraftPage = { file: string; path: string; name: string; html: string }
/** A draft the Plan shows: the folder's name, or a single page's; its pages on disk in the Plan's order. */
type Draft = { key: string; folder: boolean; pages: DraftPage[] }

/** The page the person approves the Plan on, by its name and file; the screens are drawn on it. */
async function planPage(ctx: Ctx, task: Task): Promise<{ key: string; file: string } | null> {
  const stop = await planStop(ctx, task)
  const page = stop === null ? null : await readStopPage(ctx, task, stop.id)
  return stop === null || page === null ? null : { key: stopPageName(stop.id), file: page.file }
}

/** What the Plan shows, each with its pages that exist: one check and one review for each. */
async function draftsInPlan(ctx: Ctx, task: Task, plan: string): Promise<Draft[]> {
  const drafts = new Map<string, Draft>()
  const own = await planPage(ctx, task)
  // Another stop's page shows what was found or built: no design to check.
  const reserved = new Set(await reservedPages(ctx, task))
  if (own !== null) reserved.delete(own.key)
  for (const file of new Set([...artifactsInPlan(plan), ...(own === null ? [] : [own.file])])) {
    const path = join(task.dir, file)
    if (!(await ctx.fs.exists(path))) continue
    const name = basename(file, ".html")
    const folder = folderArtifactOf(file)
    const key = folder?.name ?? name
    if (reserved.has(key)) continue
    const draft = drafts.get(key) ?? { key, folder: folder !== null, pages: [] }
    draft.pages.push({ file, path, name, html: await ctx.fs.readFile(path) })
    drafts.set(key, draft)
  }
  return [...drafts.values()]
}

const reuseHelpers = (task: Pick<Task, "runtimeDir">) => ({
  isWireframe,
  reviewFile: artifactReviewFile,
  offeredPath: offeredPath(task),
})

/** The finished drafts the Plan shows that were never handed to a fresh check: their wireframe pages left out, none already offered. */
async function uncheckedArtifacts(ctx: Ctx, task: Task, plan: string): Promise<Draft[]> {
  const drafts = await draftsInPlan(ctx, task, plan)
  const before = await adoptCompletedReviews(
    ctx,
    task,
    drafts,
    await offered(ctx, task),
    reuseHelpers(task),
  )
  return drafts
    .filter((draft) => before[draft.key] === undefined)
    .map((draft) => ({ ...draft, pages: draft.pages.filter((p) => !isWireframe(p.html)) }))
    .filter((draft) => draft.pages.length > 0)
}

/** A draft's pictures of one page; a folder draft's carry the draft's name, so a fresh check can clear them. */
const pictureName = (draft: Draft, page: DraftPage, shot: Parameters<typeof pictureFile>[1]) =>
  pictureFile(draft.folder ? `${draft.key}--${page.name}` : page.name, shot)

/**
 * The checks due now: one per finished artifact the Plan shows that has never been handed to a fresh
 * check. Each artifact is checked once: the planner fixes the findings, confirms them with its own
 * screenshots and answers each, and the check does not run again. A wireframe gets none. None for a
 * task without a user interface or a Plan without an artifact, and none while design review is off.
 */
export async function dueArtifactChecks(ctx: Ctx, task: Task, plan: string): Promise<DueChecks> {
  const due: DueChecks = { helpers: [], handles: [], seen: {}, ids: {} }
  if (!task.ui) return due
  const mode = await designReviewMode(ctx, task)
  const rawUnchecked = await uncheckedArtifacts(ctx, task, plan)
  if (mode === "off") {
    const page = await planPage(ctx, task)
    return rawUnchecked.some(({ key }) => key !== page?.key) ? { ...due, off: true } : due
  }
  if (mode === "auto" && smallRequested(task)) return due
  const unchecked =
    mode === "auto"
      ? rawUnchecked
          .map((draft) => ({
            ...draft,
            pages: draft.pages.filter((p) => !isSketch(p.html)),
          }))
          .filter((draft) => draft.pages.length > 0)
      : rawUnchecked
  if (unchecked.length === 0) return due
  // The approved Done means: Discuss's, or an adopted task's Plan (doneMeansPath).
  const discussPath = doneMeansPath(task)
  const doneMeans = (await ctx.fs.exists(discussPath))
    ? sectionText(await ctx.fs.readFile(discussPath), "Done means")
    : ""
  for (const draft of unchecked) {
    // A page of a folder draft is drawn as `artifact shot <artifact> --page <page>`.
    const pages = draft.pages.map((page) => ({
      page: page.name,
      file: page.path,
      shots: shotsOf(page.html, basename(page.path)).map((s) => ({
        ...s,
        out: join(picturesDir(task), pictureName(draft, page, s)),
      })),
    }))
    const first = pages[0] as (typeof pages)[number]
    const id = `dc-${salt(ctx)}`
    due.ids[id] = draft.key
    due.helpers.push(
      artifactCheckHelper(task, {
        id,
        name: draft.key,
        ...(draft.folder ? { artifact: draft.key, page: first.page } : {}),
        file: first.file,
        shots: first.shots,
        ...(pages.length > 1 ? { pages } : {}),
        doneMeans,
      }),
    )
    due.handles.push({
      artifact: draft.key,
      report: artifactReviewFile(draft.key),
      pictures: pages.flatMap((page) => page.shots.map((s) => s.out)),
    })
    due.seen[draft.key] = digest(draft.pages.map((p) => p.html).join("\n"))
  }
  return due
}

async function pendingCheckError(
  ctx: Ctx,
  task: Task,
  draft: Draft,
  handed: Record<string, string>,
): Promise<ValidationError | null> {
  const name = draft.key
  const report = artifactReviewFile(name)
  if (handed[name] === undefined) {
    if (draft.pages.every((p) => isWireframe(p.html))) return null
    const files = draft.pages.map((p) => p.file).join(", ")
    return {
      line: 1,
      rule: "artifact-check-current",
      message: `no fresh check of artifact ${name} was handed out yet`,
      fix_hint: `run \`qualitylayer plan draft\`: it hands out the fresh check of ${files}; save the returned report with \`qualitylayer helper result <helper id> --file <report path>\``,
      severity: "error",
    }
  }
  if (await ctx.fs.exists(join(task.dir, report))) return null
  return {
    line: 1,
    rule: "artifact-check-missing",
    message: `the fresh check of artifact ${name} has not reported yet: ${report} is not written`,
    fix_hint: `wait for the \`artifact-check\` helper; save its returned report with \`qualitylayer helper result <helper id> --file <report path>\`, then answer each finding in ${report}`,
    severity: "error",
  }
}

/**
 * Each finished artifact the Plan shows whose one fresh check has not reported: none was handed out
 * yet (`plan draft` hands it out), or its report is not written yet. `plan draft` waits for both. A page
 * changed after its check (the planner fixing the findings) needs no second one. None for a task
 * without a user interface, none for a wireframe, and none while design review is off.
 */
export async function pendingArtifactChecks(ctx: Ctx, task: Task): Promise<ValidationError[]> {
  if (!(await reviewsDesigns(ctx, task))) return []
  const planPath = join(task.dir, folderDoc("plan"))
  if (!(await ctx.fs.exists(planPath))) return []
  const drafts = await draftsInPlan(ctx, task, await ctx.fs.readFile(planPath))
  const handed = await adoptCompletedReviews(
    ctx,
    task,
    drafts,
    await offered(ctx, task),
    reuseHelpers(task),
  )
  const found = await Promise.all(drafts.map((d) => pendingCheckError(ctx, task, d, handed)))
  return found.filter((error): error is ValidationError => error !== null)
}

/**
 * Each finding of an artifact's review that has no `Answer: Taken · …` or `Answer: Kept · …` under it
 * (an `Ask` is still open): `plan draft` lists them and waits.
 */
export async function unansweredArtifactFindings(ctx: Ctx, task: Task): Promise<ValidationError[]> {
  const folder = join(task.dir, REVIEWS_DIR)
  if (!(await ctx.fs.exists(folder))) return []
  const errors: ValidationError[] = []
  for (const file of (await ctx.fs.readdir(folder)).sort((a, b) => a.localeCompare(b))) {
    if (!/^artifact-[a-z0-9-]+\.md$/.test(file)) continue
    const findings = reviewFindings(await ctx.fs.readFile(join(folder, file)))
    findings.forEach((finding, index) => {
      if (finding.stance === "taken" || finding.stance === "kept") return
      errors.push({
        line: 1,
        rule: "artifact-check-answered",
        message: `finding ${index + 1} of ${REVIEWS_DIR}/${file} has no answer yet: ${finding.what}`,
        fix_hint:
          "fix it in the artifact or keep it, and write under it `Answer: Taken · <what you changed>` or `Answer: Kept · <why it stays>`",
        severity: "error",
      })
    })
  }
  return errors
}
