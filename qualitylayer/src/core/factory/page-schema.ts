// What a stage's page outline makes of Standard's document: the schema its file follows, and the
// words that tell the agent. The file's template, the page, the Reader and the terminal all read the
// one schema. Pure and browser-safe.

import type {
  FactorySpec,
  FactoryStageDef,
  PlanCustomSectionFormat,
  ResolvedFactoryRun,
  StagePage,
} from "../../factory-contracts.ts"
import { agentFileOf, folderDoc, type Step } from "../docs/names.ts"
import type { DocSchema, SectionSpec } from "../docs/schema.ts"
import type { PageFormat } from "./page-formats.ts"
import {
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

/** How the formats of `sections` in factory.yaml are written in an outline. */
const FORMAT_OF: Record<PlanCustomSectionFormat, PageFormat> = {
  text: "text",
  "key-rows": "facts",
  bullets: "bullets",
  numbered: "steps",
  table: "table",
  gallery: "pictures",
  fold: "text",
}

/** The Plan sections and blocks a factory without a page of its own adds to a shared page. */
export function addedSections({ planSections: edits = [] }: FactoryStageDef): OutlineSection[] {
  const hints = new Map(
    edits.flatMap((edit) => (edit.op === "add" ? [[edit.id, edit.hint ?? ""] as const] : [])),
  )
  return resolvePlanLayout({ taskType: "feature", edits, verifyProvesAcceptance: true })
    .orderedSlots.filter((slot) => !slot.builtIn && !slot.omittedFromPrompt)
    .map((slot) => ({
      ...sectionAt(slot.title, 0),
      format: FORMAT_OF[slot.format ?? "text"],
      formatWritten: slot.format !== undefined,
      folded: slot.format === "fold",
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

const listed = (names: readonly string[], as: (name: string) => string) =>
  names.length < 2
    ? names.map(as).join("")
    : `${names.slice(0, -1).map(as).join(", ")} and ${as(names.at(-1) ?? "")}`
const headings = (names: readonly string[]) => listed(names, (name) => `\`### ${name}\``)

/** `{ named }` where the author names the parts, `{ free }` where the agent does. */
function shape(names: readonly string[], named: string, free: string): string {
  return names.length > 0 ? named : free
}

/** What the agent writes for a format; empty for plain text. */
function formatWords(format: PageFormat, names: readonly string[]): string {
  const each = names.length > 0 ? `, one for ${listed(names, (name) => name)}` : ""
  switch (format) {
    case "text":
      return ""
    case "note":
    case "warning":
      return "a few sentences"
    case "tabs":
      return shape(names, `one part each under ${headings(names)}`, "one `### Name` for each part")
    case "bullets":
      return "a list, each item opening in bold"
    case "steps":
      return "a numbered list, each step opening in bold"
    case "checklist":
      return "a list of `- [ ] item`"
    case "columns":
      return shape(names, `a list under ${headings(names)}`, "a list under each `### Name`")
    case "cards":
      return shape(
        names,
        `a line or a picture each under ${headings(names)}`,
        "`### Title` and a line or a picture for each",
      )
    case "options":
      return "`### Name` for each, `(chosen)` after the name of the one taken"
    case "timeline":
      return "a list of `- **When:** what`"
    case "numbers":
      return `a list of \`- **Label:** figure, a few words\`${each}`
    case "facts":
      return `a list of \`- **Label:** text\`${each}`
    case "table":
      return shape(names, `a table with the columns ${names.join(", ")}`, "a table")
    case "diagram":
      return "a Mermaid diagram with a title"
    case "pictures":
      return "`![What it shows](evidence/name.png)`, one a line"
    case "artifact":
      return "an artifact"
    case "compare":
      return "two pictures, before and after"
    case "snippet":
      return "a code fence that names the language, then the file"
    case "diff":
      return "a `diff` fence"
    case "files":
      return "a list of `` - `path` (new, changed or removed) why ``"
  }
}

const onlyIf = (section: OutlineSection | null) =>
  section?.onlyIf == null ? null : `only if ${section.onlyIf}`

/** A comment holds one line and cannot hold its own end mark. */
const inComment = (text: string) => text.replaceAll("-->", "→").replace(/\s+/g, " ").trim()

/** One of the outline's own sections, on Standard's when it carries the same heading. */
function ownSpec(section: OutlineSection, standard: SectionSpec | undefined): SectionSpec {
  const when = onlyIf(section)
  const kept = section.formatWritten || section.block !== null ? undefined : standard
  const words = section.block === null ? formatWords(section.format, section.names) : ""
  const hint = [kept?.hint ?? words, section.hint]
    .map(inComment)
    .filter((each) => each !== "")
    .join("; ")
  return {
    heading: section.title,
    file: "people",
    required: when === null,
    show: section.folded || section.group?.folded ? "lead-folded" : "lead",
    writer: "agent",
    ...(hint === "" ? {} : { hint }),
    ...(when === null ? {} : { when: inComment(when) }),
    ...(kept?.skeleton === undefined ? {} : { skeleton: kept.skeleton }),
  }
}

/** A part of QualityLayer's keeps its heading, its writer and its marker in the file. */
function partSpec(spec: SectionSpec, section: OutlineSection | null): SectionSpec {
  if (section === null) return spec
  const when = onlyIf(section)
  const hint = [spec.hint ?? "", inComment(section.hint)].filter((each) => each !== "").join("; ")
  return {
    ...spec,
    show: section.folded ? "lead-folded" : "lead",
    ...(hint === "" ? {} : { hint }),
    ...(when === null ? {} : { required: false, when: inComment(when) }),
  }
}

/** Sections of Standard's file that stay whatever the page shows, since QualityLayer reads them. */
const stays = (section: SectionSpec) =>
  section.writer === "ql" || ["Your request", "Prerequisites"].includes(section.heading)

/**
 * Standard's schema of the step's file with the page's sections in place of its own, in their order.
 * What QualityLayer writes or reads there beside the page stays: before the page's sections when
 * Standard opens with it, else after them.
 */
export function pageSchema(standard: DocSchema, page: FactoryPageOutline): DocSchema {
  const specOf = (title: string) =>
    standard.sections.find((spec) => titleKey(spec.heading) === titleKey(title))
  const sections = page.entries.flatMap((entry) => {
    const spec = specOf(entry.part?.title ?? entry.title)
    if (entry.part !== null) return spec === undefined ? [] : [partSpec(spec, entry.section)]
    return entry.section === null ? [] : [ownSpec(entry.section, spec)]
  })
  const named = new Set(sections.map((spec) => spec.heading))
  const first = standard.sections.findIndex((spec) => named.has(spec.heading))
  const kept = standard.sections
    .map((spec, at) => ({ spec, opens: at < first }))
    .filter(({ spec }) => !named.has(spec.heading) && stays(spec))
  return {
    ...standard,
    sections: [
      ...kept.filter((each) => each.opens).map((each) => each.spec),
      ...sections,
      ...kept.filter((each) => !each.opens).map((each) => each.spec),
    ],
  }
}

/** Parts the agent writes; QualityLayer fills the others between their markers. */
const AGENT_PARTS: Record<PageSurface, ReadonlySet<string>> = {
  plan: new Set(["summary", "done means"]),
  build: new Set(),
  verify: new Set(["why", "diagrams", "interface"]),
}

/** `- **Risks** (a table with the columns Risk, What we do; only if needed): six words an item.` */
function sectionLine(entry: PageEntry, indent: string): string {
  const { section, part } = entry
  const how =
    section === null || part !== null
      ? ""
      : section.block === null
        ? section.formatWritten
          ? formatWords(section.format, section.names)
          : ""
        : "as asked below"
  const when = part?.when === undefined ? "" : `when ${part.when}`
  const tags = [how, onlyIf(section) ?? when].filter((each) => each !== "").join("; ")
  const hint = (section?.hint ?? "").replaceAll("\n", `\n${indent}  `)
  return `${indent}- **${part?.title ?? entry.title}**${tags && ` (${tags})`}${hint && `: ${hint}`}`
}

function sectionLines(entries: readonly PageEntry[]): string[] {
  let group: string | null = null
  return entries.flatMap((entry) => {
    const words = entry.section?.group?.hint ?? ""
    const opens = words !== "" && words !== group
    group = words
    return [
      ...(opens ? [`- ${words.replaceAll("\n", "\n  ").replace(/[.:]$/, "")}:`] : []),
      sectionLine(entry, words === "" ? "" : "  "),
    ]
  })
}

/** What the page asks of the agent, as its stage's brief says it; the blocks ask for theirs below it. */
export function pageText(run: Pick<ResolvedFactoryRun, "pinnedTexts">, stage: FactoryStageDef) {
  const page = stagePage(stage)
  if (page === null) return ""
  const step = PAGE_STEP[page.surface]
  const entries = page.entries.filter(
    ({ part, section }) =>
      part === null || AGENT_PARTS[page.surface].has(part.id) || (section?.hint ?? "") !== "",
  )
  const own = page.entries.filter((entry) => entry.part === null)
  const conditions = page.entries.some((entry) => onlyIf(entry.section) !== null)
  const name = { plan: "Plan", build: "Implement", verify: "Verify" }[page.surface]
  if (entries.length === 0) return page.intro && `**The ${name} page.** ${page.intro}`
  return [
    `**The ${name} page.** \`${folderDoc(step)}\` has these sections, in this order, in place of Standard's. Keep the headings.`,
    page.intro,
    sectionLines(entries).join("\n"),
    [
      conditions
        ? `Leave out an *only if* section that does not apply, and say why in one line under \`## Left out\` in \`${agentFileOf(step)}\`.`
        : "",
      own.length > 0
        ? `${conditions ? "Another" : "A"} section that does not apply says \`None:\` and the reason.`
        : "",
      entries.length < page.entries.length
        ? "QualityLayer writes the sections this list does not name."
        : "",
      "Use a diagram or an artifact in any section where it says more than words. Add a section when the person needs one.",
    ]
      .filter((each) => each !== "")
      .join(" "),
    ...own.flatMap(({ title, section }) => {
      const asked = section?.block ? (run.pinnedTexts?.[section.block]?.trim() ?? "") : ""
      return asked === "" ? [] : [`### ${title}\n\n${asked}`]
    }),
  ]
    .filter((each) => each !== "")
    .join("\n\n")
}
