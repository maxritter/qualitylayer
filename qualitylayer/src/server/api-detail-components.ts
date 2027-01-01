// The component sections in a factory task's detail, read-only with their Markdown fallback: each `ql-data`
// fence of the Plan, each component the plan stage's layout places, and what a stage's own component draws.

import type { Step } from "../core/docs/names.ts"
import { splitSections } from "../core/docs/sections.ts"
import { leftNow } from "../core/done/left-open.ts"
import { environmentView, readEnvironment } from "../core/environment/state.ts"
import { componentEngine } from "../core/factory/index.ts"
import { PAGE_STEP, stagePage } from "../core/factory/page-schema.ts"
import { resolvePinnedComponent } from "../core/factory/pinned-texts.ts"
import { resolvePlanLayout } from "../core/factory/plan-sections.ts"
import {
  extractQlDataFences,
  projectComponentSection,
  readStageDataFile,
} from "../core/factory-runtime/component-data.ts"
import { checkoutIdOf } from "../core/factory-runtime/paths.ts"
import { readTaskFactoryRun } from "../core/factory-runtime/pin-store.ts"
import { settledRecords } from "../core/factory-runtime/settled.ts"
import { readSuiteProgress } from "../core/factory-runtime/suite-progress.ts"
import { knownAhead } from "../core/pages/known-ahead.ts"
import { type Task, taskDocPath } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import type { ComponentRef, ComponentRenderSpec, ResolvedFactoryRun } from "../factory-contracts.ts"
import type { PageBlockView, TaskDetail } from "./api-types.ts"

type ComponentView = NonNullable<TaskDetail["componentSections"]>[number]

type StageComponents = {
  task: Task
  run: ResolvedFactoryRun
  scope: { projectId: string; checkoutId: string }
  fences: ReturnType<typeof extractQlDataFences>
  stageId: string | undefined
}

type Section = {
  title: string
  render: ComponentRenderSpec
  source: "markdown" | "fence" | "file"
  explicitData: unknown
  viewDigest: string
}

/** What the agent wrote for the component: under the stage's name, or the component's where they differ. */
async function stageFileData(
  ctx: Ctx,
  task: Task,
  stageId: string,
  ref: ComponentRef,
): Promise<unknown> {
  for (const name of new Set([stageId, ref.slice(ref.lastIndexOf("/") + 1)])) {
    const fileContent = await readStageDataFile(ctx, task, name)
    if (!fileContent) continue
    try {
      return JSON.parse(fileContent)
    } catch {
      return undefined
    }
  }
  return undefined
}

/** Fills the section from the component as it loads; whatever loaded before a failure stays. */
async function loadSection(ctx: Ctx, plan: StageComponents, ref: ComponentRef, section: Section) {
  const { run, scope, task } = plan
  const loaded = await resolvePinnedComponent(ctx, task.repoRoot, scope, run.pinnedSpec, ref)
  if (!loaded) return
  const pinned = run.pinnedSpec.components[ref]
  if (pinned && pinned.digest !== loaded.descriptor.digest) return
  section.title = loaded.descriptor.title || ref
  section.source = loaded.descriptor.dataSource ?? "fence"
  const { renderSpec } = loaded
  if (renderSpec) {
    section.render = renderSpec
    if (renderSpec.tier === 2) section.viewDigest = renderSpec.viewDigest
  }
  if (section.explicitData === undefined && section.source === "file" && plan.stageId)
    section.explicitData = await stageFileData(ctx, plan.task, plan.stageId, ref)
}

async function projectOneComponent(
  ctx: Ctx,
  plan: StageComponents,
  ref: ComponentRef,
): Promise<ComponentView> {
  const fence = plan.fences.get(ref)
  const compMeta = plan.run.pinnedSpec.components[ref]
  const section: Section = {
    title: ref,
    render: { tier: 1, tree: [] },
    source: "fence",
    explicitData: fence?.data ?? undefined,
    viewDigest: "",
  }
  try {
    await loadSection(ctx, plan, ref, section)
  } catch {
    // Missing/unreadable component degrades gracefully to Markdown fallback.
  }
  return projectComponentSection(
    {
      component: ref,
      componentDigest: compMeta?.digest ?? section.viewDigest,
      title: section.title,
      render: section.render,
      source: section.source,
      markdown: fence?.rawJson ?? "",
      explicitData: section.explicitData,
      readOnly: true,
    },
    componentEngine,
  ).view
}

/** A factory task's pinned run, its Plan's component sections and its pages' blocks; nothing for any other task. */
export async function readFactoryFields(
  ctx: Ctx,
  task: Task,
): Promise<
  Pick<
    TaskDetail,
    | "factoryRun"
    | "settledRecords"
    | "suiteProgress"
    | "notDue"
    | "passedBefore"
    | "environment"
    | "componentSections"
    | "pageBlocks"
  >
> {
  if (task.layout !== "factory-v1") return {}
  const factoryRun = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  if (factoryRun === null) return {}
  const environment = factoryRun.pinnedSpec.environment
    ? await readEnvironment(ctx, task.runtimeDir)
    : null
  const suiteProgress = await readSuiteProgress(ctx, task, factoryRun.executingAttemptId)
  const ahead = await knownAhead(ctx, task, factoryRun).catch(() => null)
  const componentSections = await readComponentSections(ctx, task, factoryRun)
  const pageBlocks = await readPageBlocks(ctx, task, factoryRun)
  const settled = settledRecords(factoryRun, await leftNow(ctx, task))
  return {
    factoryRun,
    ...(settled.length > 0 ? { settledRecords: settled } : {}),
    ...(suiteProgress ? { suiteProgress } : {}),
    ...(ahead ?? {}),
    ...(environment ? { environment: environmentView(environment, ctx.clock.now()) } : {}),
    ...(componentSections ? { componentSections } : {}),
    ...(pageBlocks.length > 0 ? { pageBlocks } : {}),
  }
}

const textOfStep = async (ctx: Ctx, task: Task, step: Step): Promise<string> =>
  (await ctx.fs.exists(taskDocPath(task, step)))
    ? await ctx.fs.readFile(taskDocPath(task, step)).catch(() => "")
    : ""

/** Each `block:` section of the task's pages, with the data of its own section. */
async function readPageBlocks(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
): Promise<PageBlockView[]> {
  const blocks: PageBlockView[] = []
  for (const stage of Object.values(run.pinnedSpec.blueprint.stages)) {
    const page = stagePage(stage)
    const drawn = page?.entries.filter((entry) => entry.section?.block != null) ?? []
    if (page === null || drawn.length === 0) continue
    const { sections } = splitSections(await textOfStep(ctx, task, PAGE_STEP[page.surface]))
    for (const { title, section } of drawn) {
      const written = sections.find((each) => each.title === title)?.markdown ?? ""
      const from: StageComponents = {
        task,
        run,
        scope: { projectId: run.projectId, checkoutId: checkoutIdOf(task.repoRoot) },
        fences: extractQlDataFences(written),
        stageId: stage.id,
      }
      const view = await projectOneComponent(ctx, from, section?.block as ComponentRef)
      blocks.push({ surface: page.surface, title, view })
    }
  }
  return blocks
}

async function readComponentSections(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
): Promise<TaskDetail["componentSections"]> {
  const fences = extractQlDataFences(await textOfStep(ctx, task, "plan"))
  const planStage = Object.values(run.pinnedSpec.blueprint.stages).find((s) => s.surface === "plan")
  const layoutRefs = planStage?.planSections
    ? resolvePlanLayout({
        taskType: task.type === "bugfix" ? "bugfix" : "feature",
        edits: planStage.planSections,
        verifyProvesAcceptance: true,
      }).orderedSlots.flatMap((slot) => (slot.component ? [slot.component] : []))
    : []
  const refs = new Set<ComponentRef>([...fences.keys(), ...layoutRefs])
  const plan: StageComponents = {
    task,
    run,
    scope: { projectId: run.projectId, checkoutId: checkoutIdOf(task.repoRoot) },
    fences,
    stageId: planStage?.id,
  }
  const views: ComponentView[] = []
  for (const ref of refs) views.push(await projectOneComponent(ctx, plan, ref))
  for (const { id, surface, component } of Object.values(run.pinnedSpec.blueprint.stages)) {
    if (component === undefined || surface === "plan" || refs.has(component)) continue
    const own = { ...plan, fences: new Map(), stageId: id }
    const view = await projectOneComponent(ctx, own, component)
    // Nothing written yet: the stage's own words stand alone.
    if (view.data !== null) views.push(view)
  }
  return views.length > 0 ? views : undefined
}
