// The Plan's component sections in a factory task's detail: each `ql-data` fence and each component
// the plan stage's layout places, projected read-only with its Markdown fallback.

import type { Step } from "../core/docs/names.ts"
import { splitSections } from "../core/docs/sections.ts"
import { validateComponentTree } from "../core/factory/components/manifest.ts"
import { componentEngine } from "../core/factory/index.ts"
import { PAGE_STEP, stagePage } from "../core/factory/page-schema.ts"
import { resolvePlanLayout } from "../core/factory/plan-sections.ts"
import { hasValidGrant } from "../core/factory-runtime/component-consent.ts"
import {
  extractQlDataFences,
  projectComponentSection,
  readStageDataFile,
} from "../core/factory-runtime/component-data.ts"
import { checkoutIdOf } from "../core/factory-runtime/paths.ts"
import { readTaskFactoryRun } from "../core/factory-runtime/pin-store.ts"
import { readSuiteProgress } from "../core/factory-runtime/suite-progress.ts"
import { type Task, taskDocPath } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import type { ComponentRef, ComponentRenderSpec, ResolvedFactoryRun } from "../factory-contracts.ts"
import type { PageBlockView, TaskDetail } from "./api-types.ts"

type ComponentView = NonNullable<TaskDetail["componentSections"]>[number]
type Loaded = Awaited<ReturnType<typeof componentEngine.loadComponent>>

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
  origin: "builtin" | "local" | "import"
}

function parsedRenderSpec(loaded: Loaded) {
  if (!loaded.rawFiles["component.yaml"]) return undefined
  return validateComponentTree({
    ref: loaded.descriptor.ref,
    origin: loaded.descriptor.origin,
    folderName: loaded.descriptor.name,
    relDir: loaded.descriptor.relDir,
    rawFiles: loaded.rawFiles,
    trust: loaded.descriptor.trust,
    gitShareState: loaded.descriptor.gitShareState,
    usedBy: loaded.descriptor.usedBy,
  }).renderSpec
}

async function consentToView(
  ctx: Ctx,
  plan: StageComponents,
  ref: ComponentRef,
  loaded: Loaded,
  section: Section,
) {
  const { render } = section
  if (render.tier !== 2) return
  const consented =
    section.origin === "builtin" ||
    (await hasValidGrant(ctx, plan.scope, {
      kind: "component",
      id: ref,
      digest: loaded.descriptor.digest,
      capabilities: ["view"],
    }))
  if (!consented) {
    // Unconsented Tier 2 degrades cleanly to its mandatory Tier 1 fallback.
    section.render = { tier: 1, tree: render.fallback }
  } else {
    section.viewDigest = render.viewDigest
  }
}

async function stageFileData(ctx: Ctx, task: Task, stageId: string): Promise<unknown> {
  const fileContent = await readStageDataFile(ctx, task.repoRoot, task.slug, stageId)
  if (!fileContent) return undefined
  try {
    return JSON.parse(fileContent)
  } catch {
    return undefined
  }
}

/** Fills the section from the component as it loads; whatever loaded before a failure stays. */
async function loadSection(ctx: Ctx, plan: StageComponents, ref: ComponentRef, section: Section) {
  const loaded = await componentEngine.loadComponent(ctx, plan.scope, ref)
  const pinned = plan.run.pinnedSpec.components[ref]
  if (pinned && pinned.digest !== loaded.descriptor.digest) return
  section.origin = loaded.descriptor.origin
  section.title = loaded.descriptor.title || ref
  section.source = loaded.descriptor.dataSource ?? "fence"
  const renderSpec = parsedRenderSpec(loaded)
  if (renderSpec) {
    section.render = renderSpec
    await consentToView(ctx, plan, ref, loaded, section)
  }
  if (section.explicitData === undefined && section.source === "file" && plan.stageId)
    section.explicitData = await stageFileData(ctx, plan.task, plan.stageId)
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
    origin: compMeta?.origin ?? "local",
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
): Promise<Pick<TaskDetail, "factoryRun" | "suiteProgress" | "componentSections" | "pageBlocks">> {
  if (task.layout !== "factory-v1") return {}
  const factoryRun = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  if (factoryRun === null) return {}
  const suiteProgress = await readSuiteProgress(ctx, task, factoryRun.executingAttemptId)
  const componentSections = await readComponentSections(ctx, task, factoryRun)
  const pageBlocks = await readPageBlocks(ctx, task, factoryRun)
  return {
    factoryRun,
    ...(suiteProgress ? { suiteProgress } : {}),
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
    const { sections } = splitSections(await textOfStep(ctx, task, PAGE_STEP[page.surface]), [])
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
  if (refs.size === 0) return undefined
  const plan: StageComponents = {
    task,
    run,
    scope: { projectId: run.projectId, checkoutId: checkoutIdOf(task.repoRoot) },
    fences,
    stageId: planStage?.id,
  }
  const views: ComponentView[] = []
  for (const ref of refs) views.push(await projectOneComponent(ctx, plan, ref))
  return views
}
