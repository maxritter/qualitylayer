// The Plan's brief: its one text for the whole step (understand, read, ask, write, draft, gate), its
// templates and the helpers it starts. The research helpers start once, when the numbered questions
// are written under *Questions for helpers* in the Plan's agents' file.

import { phaseText } from "#workflow"
import type { Ctx, ValidationError } from "../../ctx.ts"
import { type DueChecks, dueArtifactChecks, noteArtifactChecksOffered } from "../artifact-check.ts"
import { type FiledHelper, type Helper, researchHelpers, withBriefFiles } from "../briefs.ts"
import { contextOf } from "../build-package.ts"
import { ciWorkflows } from "../ci-parity.ts"
import { sectionText } from "../docs/build-log.ts"
import { parseDoc, withFrontmatter } from "../docs/frontmatter.ts"
import { agentFileOf, folderDoc, RESEARCH_QUESTIONS } from "../docs/names.ts"
import { GUIDANCE_PREFIX, schemaForDoc, templateFrom } from "../docs/schema.ts"
import { wasDrafted } from "../gate/draft.ts"
import { outsideApp } from "../gate/outside-wait.ts"
import { staff } from "../helper-staff.ts"
import { helperResults, startHelpers } from "../helpers.ts"
import { handleOf, readRun } from "../review/cross.ts"
import { designField } from "../share/task-design.ts"
import { isAdopted, originalFile, originalPath } from "../task/adoption.ts"
import { originalPlanContext, titleForAgent } from "../task/adoption-context.ts"
import { type Task, withoutBareSlots } from "../task/store.ts"
import { taskFlow } from "../task-flow.ts"
import {
  agentsFields,
  artifactToolsField,
  at,
  base,
  firstOffer,
  flowFields,
  type NextPayload,
} from "./shared.ts"

/** The reply's helper fields for a set just handed out. */
export const helperFields = (on: (Helper | FiledHelper)[]): NextPayload => ({
  ...(on.length === 1 ? { helper: on[0] } : {}),
  ...(on.length > 1 ? { helpers: on } : {}),
})

/** The marker that the research helpers were handed out once for this task. */
const RESEARCH_OFFERED = "research-offered"

/**
 * The research helpers of a task, handed out once, as soon as the numbered questions are written
 * under *Questions for helpers* in `agents/01-plan.md`. None for a small task or a bug, and none
 * when the scaling rules read the task alone: the planner answers those itself.
 */
async function researchStart(
  ctx: Ctx,
  task: Task,
): Promise<{ on: Helper[]; start: string; own: string }> {
  const none = { on: [], start: "", own: "" }
  if (task.type !== "feature") return none
  const path = `${task.dir}/${agentFileOf("plan")}`
  const written = (await ctx.fs.exists(path)) ? await ctx.fs.readFile(path) : ""
  if (sectionText(written, RESEARCH_QUESTIONS) === "") return none
  if (!(await taskFlow(ctx, task)).flow.researchHelpers) return none
  if (!(await firstOffer(ctx, task, RESEARCH_OFFERED))) return none
  const staffed = await staff(ctx, await researchHelpers(ctx, task))
  await startHelpers(ctx, task, staffed.on)
  return staffed
}

/** The fresh checks of the artifacts the written Plan shows that are due now (none before the Plan exists). */
async function artifactChecksDue(ctx: Ctx, task: Task, planExists: boolean): Promise<DueChecks> {
  if (!planExists) return { helpers: [], handles: [], seen: {}, ids: {} }
  return dueArtifactChecks(ctx, task, await ctx.fs.readFile(at(task, "plan")))
}

/**
 * The design checks due for the Plan's artifacts, handed out now (`plan draft` and `brief plan`):
 * the helpers started, their handles, and the brief for the session when helpers run here.
 */
export async function artifactCheckHelpers(
  ctx: Ctx,
  task: Task,
): Promise<{ on: FiledHelper[]; off: string; handles: unknown[] }> {
  const checks = await artifactChecksDue(ctx, task, await ctx.fs.exists(at(task, "plan")))
  const staffed = await staff(ctx, checks.helpers)
  await startHelpers(ctx, task, staffed.on)
  await noteArtifactChecksOffered(ctx, task, checks.seen, checks.ids)
  // Each with its brief in a file: `plan draft` hands them out in a reply of its own.
  const on = await withBriefFiles(ctx, task, staffed.on)
  return { on, off: staffed.off, handles: checks.handles }
}

/** The Plan's text for this task: a bug's adds its own, an adopted plan maps the person's original. */
export const planText = (task: Task): string =>
  phaseText(isAdopted(task) ? "plan-adopted" : task.type === "bugfix" ? "plan-bugfix" : "plan") ??
  ""

/** A Plan written over its template: no guidance left, and its Done means section there. */
const writtenPlan = (text: string): boolean =>
  !text.includes(GUIDANCE_PREFIX) && /^## Done means\s*$/m.test(text)

/**
 * The agreement's template with the front matter `01-plan.md` has, so writing it never drops the task's
 * identity. It is the same in every factory: what a factory wants shown stands on the page.
 */
function planTemplate(task: Task, planContent: string): string | undefined {
  const schema = schemaForDoc(folderDoc("plan"), task)
  if (schema === undefined) return undefined
  const body = withoutBareSlots(templateFrom(schema))
  const { frontmatter } = parseDoc(planContent)
  return frontmatter !== null ? withFrontmatter(frontmatter, body) : body
}

/**
 * The agents' file, headed by the task's title. Someone else's title comes beside it instead, quoted:
 * the template's front matter keeps it as written, since the planner writes that back.
 */
async function agentsFileFields(ctx: Ctx, task: Task): Promise<NextPayload> {
  const title = await titleForAgent(ctx, task)
  if (title === task.title) return agentsFields(ctx, task, "plan", `Plan: ${title}`)
  return { title, ...(await agentsFields(ctx, task, "plan", "Plan")) }
}

/**
 * `brief plan`: the Plan's text, its two files' templates while they are unwritten, the research
 * helpers once their questions are written, and the artifact checks that are due. Its move is
 * `plan draft`, then `gate open plan`.
 */
export async function planPayload(
  ctx: Ctx,
  task: Task,
  errors?: ValidationError[],
): Promise<NextPayload> {
  const plan = at(task, "plan")
  const exists = await ctx.fs.exists(plan)
  const planContent = exists ? await ctx.fs.readFile(plan) : ""
  const flow = await taskFlow(ctx, task)
  const original = isAdopted(task) ? await originalFile(ctx, task) : null
  const drafted = await wasDrafted(ctx, task)
  const review = drafted ? await readRun(ctx, task, "plan") : null
  const research = await researchStart(ctx, task)
  const reports = await helperResults(ctx, task)
  const staffed = await artifactCheckHelpers(ctx, task)
  const helpers = [...research.on, ...staffed.on]
  return base(task, {
    phase: "plan",
    ui: task.ui,
    document: plan,
    instructions: [research.own, staffed.off, planText(task)]
      .filter((part) => part !== "")
      .join("\n\n"),
    ...(research.start !== "" ? { helper_start: research.start } : {}),
    ...helperFields(helpers),
    ...(reports.length > 0 ? { research_reports: reports } : {}),
    ...(staffed.handles.length > 0 ? { artifact_checks: staffed.handles } : {}),
    // The Plan file holds the task's identity from its start: until its guidance is written over,
    // the template naming every section comes with the brief, carrying its front matter intact.
    // (an adopted plan's file starts with the request alone, no section yet).
    ...(exists && writtenPlan(planContent)
      ? { existing: true }
      : { template: planTemplate(task, planContent) }),
    ...(await agentsFileFields(ctx, task)),
    ci_workflows: await ciWorkflows(ctx, task.repoRoot),
    context: await contextOf(ctx, "plan", task, original ? [originalPath(task, original)] : []),
    ...(original ? await originalPlanContext(ctx, task) : {}),
    ...(await designField(ctx, task)),
    ...(task.ui ? await artifactToolsField(ctx, task) : {}),
    ...flowFields(flow),
    ...(review !== null ? { reviews: [handleOf(task, review, outsideApp(ctx, task))] } : {}),
    then_do: drafted ? "qualitylayer gate open plan" : "qualitylayer plan draft",
    ...(errors !== undefined ? { errors } : {}),
  })
}
