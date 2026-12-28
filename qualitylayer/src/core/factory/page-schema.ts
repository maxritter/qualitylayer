// Browser-safe. The Studio and the agent read the same sections from a pinned outline.
// The plain documents keep their own schemas, including the markers QualityLayer writes.

import type {
  FactorySpec,
  FactoryStageDef,
  ResolvedFactoryRun,
  StagePage,
} from "../../factory-contracts.ts"
import type { Step } from "../docs/names.ts"
import type { DocSchema, SectionSpec } from "../docs/schema.ts"
import { stopOf } from "../stop/names.ts"
import {
  drawingSections,
  type OutlineSection,
  type PageEntry,
  type PageOutline,
  type PageSurface,
  pageEntries,
  parsePageOutline,
  sectionAt,
  titleKey,
} from "./page-outline.ts"
import { resolvePlanLayout } from "./plan-sections.ts"

export const PAGE_SURFACE: Record<Step, PageSurface> = {
  plan: "plan",
  implement: "build",
  verify: "verify",
}
export const PAGE_STEP: Record<PageSurface, Step> = {
  plan: "plan",
  build: "implement",
  verify: "verify",
}

export type FactoryPageOutline = PageOutline & {
  page: StagePage
  surface: PageSurface
  entries: PageEntry[]
}

/** The Plan sections and blocks a factory without a page of its own adds to a shared page. */
export function addedSections({ planSections: edits = [] }: FactoryStageDef): OutlineSection[] {
  if (!edits.length) return []
  const hints = new Map(
    edits.flatMap((edit) => (edit.op === "add" ? [[edit.id, edit.hint ?? ""] as const] : [])),
  )
  return resolvePlanLayout({ taskType: "feature", edits, verifyProvesAcceptance: true })
    .orderedSlots.filter((slot) => !slot.builtIn && !slot.omittedFromPrompt)
    .map((slot) => ({
      ...sectionAt(slot.title, 0),
      block: slot.component ?? null,
      hint: hints.get(slot.id) ?? "",
    }))
}

/** A stage's page, read; null for a stage that shows Standard's. */
export function stagePage(stage: FactoryStageDef): FactoryPageOutline | null {
  const { page, surface } = stage
  if (page === undefined || (surface !== "plan" && surface !== "build" && surface !== "verify"))
    return null
  const outline = parsePageOutline(page.text, surface)
  const taken = new Set(outline.sections.map((section) => titleKey(section.title)))
  const added = addedSections(stage).filter((section) => !taken.has(titleKey(section.title)))
  const group = outline.sections.findIndex((section) => section.group !== null)
  const at = group === -1 ? outline.sections.length : group
  const sections = outline.sections.toSpliced(at, 0, ...added)
  return {
    ...outline,
    sections,
    page,
    surface,
    entries: pageEntries({ ...outline, sections }, surface),
  }
}

/** The page of a run's plan, build or verify stage; null where it shows Standard's. */
export function pageOf(
  run: { pinnedSpec: Pick<FactorySpec, "blueprint"> } | null | undefined,
  surface: PageSurface,
): FactoryPageOutline | null {
  const stage = Object.values(run?.pinnedSpec.blueprint.stages ?? {}).find(
    (each) => each.surface === surface,
  )
  return stage === undefined ? null : stagePage(stage)
}

const onlyIf = (section: OutlineSection | null) =>
  section?.onlyIf == null ? null : `only if ${section.onlyIf}`

/** A comment holds one line and cannot hold its own end mark. */
const inComment = (text: string) => text.replaceAll("-->", "→").replace(/\s+/g, " ").trim()

/** Older tasks may have these sections in Markdown. A drawing never requires them there. */
export function pageSchema(standard: DocSchema, page: FactoryPageOutline): DocSchema {
  const known = new Set(standard.sections.map(({ heading }) => titleKey(heading)))
  const extra = page.sections
    .filter((section) => !section.part && !section.leaveOut && !known.has(titleKey(section.title)))
    .map((section): SectionSpec => {
      const when = onlyIf(section)
      return {
        heading: section.title,
        file: "people",
        required: false,
        show: "lead",
        writer: "agent",
        ...(section.hint && { hint: inComment(section.hint) }),
        ...(when && { when: inComment(when) }),
      }
    })
  return extra.length ? { ...standard, sections: [...standard.sections, ...extra] } : standard
}

type PageRun = Pick<ResolvedFactoryRun, "pinnedTexts"> &
  Partial<Pick<ResolvedFactoryRun, "pinnedSpec" | "attempts">>

export type StopSections = Pick<PageOutline, "intro" | "sections">

/** Only the sections the author named belong on the drawing. The rest are document markers. */
function requested(stage: FactoryStageDef): StopSections {
  const page = stagePage(stage)
  if (page === null) return { intro: "", sections: addedSections(stage) }
  return { intro: page.intro, sections: drawingSections(page, page.surface) }
}

/** A build can be followed by checks, reviews or a factory's own stages before anyone stops. */
export function stopSections(stage: FactoryStageDef, run?: PageRun): StopSections {
  const blueprint = run?.pinnedSpec?.blueprint
  if (stage.surface === "build") return { intro: "", sections: [] }
  const own = requested(stage)
  if (!blueprint || stopOf(stage) === null) return own
  // Follow the actual route on branches and retries. The Studio has no run yet.
  const visits = run.attempts?.map(({ stageId }) => stageId)
  const order = visits?.at(-1) === stage.id ? visits : blueprint.stageOrder
  const index = order.lastIndexOf(stage.id)
  for (let at = index - 1; at >= 0; at--) {
    const earlier = blueprint.stages[order[at] ?? ""]
    if (!earlier || earlier.id === stage.id) continue
    if (earlier.surface === "build") {
      const build = requested(earlier)
      return {
        intro: [own.intro, build.intro].filter(Boolean).join("\n\n"),
        sections: [...own.sections, ...build.sections],
      }
    }
    if (stopOf(earlier)) break
  }
  return own
}

/** What the author keeps off the page, by title. */
export const leftOut = (run: PageRun, stage: FactoryStageDef): string[] =>
  stopSections(stage, run).sections.flatMap(({ leaveOut, title }) => (leaveOut ? [title] : []))

function line(title: string, hint: string, indent = "", condition: string | null = null) {
  const words = hint.replaceAll("\n", `\n${indent}  `)
  return `${indent}- **${title}**${condition ? ` (${condition})` : ""}${words && `: ${words}`}`
}

export function pageText(stage: FactoryStageDef): string
export function pageText(run: PageRun, stage: FactoryStageDef): string
export function pageText(...args: [FactoryStageDef] | [PageRun, FactoryStageDef]): string {
  const [run, stage] = args.length === 1 ? [undefined, args[0]] : args
  const { intro, sections: named } = stopSections(stage, run)
  const sections = named.filter(({ leaveOut }) => !leaveOut)
  const lines = sections.flatMap((section, at) => {
    const { group, title, block, hint } = section
    const condition = onlyIf(section)
    const prompt = block ? run?.pinnedTexts?.[block]?.trim() || `block: ${block}` : ""
    const indent = group ? "  " : ""
    return [
      ...(group && group !== sections[at - 1]?.group ? [line(group.title, group.hint)] : []),
      line(title, [hint, prompt].filter(Boolean).join("\n"), indent, condition),
    ]
  })
  return [intro, ...lines].filter(Boolean).join("\n")
}
