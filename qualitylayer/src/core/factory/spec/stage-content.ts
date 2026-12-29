// What a stage writes and shows: its Plan sections, its building blocks and its page.
import type {
  ComponentRef,
  PlanSectionEdit,
  StagePage,
  StageSurface,
} from "../../../factory-contracts.ts"
import type { PinnedComponentClosure } from "../components/expand.ts"
import { extensionOf, type Fields, stringsOf, textOf } from "../document-values.ts"
import type { FrontmatterDocument } from "../yaml-cst.ts"
import { parseSectionEdits } from "./section-edits.ts"

type StageBlocks = {
  all: readonly ComponentRef[]
  build: ComponentRef[]
  verify: ComponentRef[]
}

export function blocksOf(ext: Fields, components: PinnedComponentClosure): StageBlocks {
  const all = (stringsOf(ext.blocks) ?? []) as ComponentRef[]
  return {
    all,
    build: all.filter((ref) => components[ref]?.kind === "build-block"),
    verify: all.filter((ref) => components[ref]?.kind === "verify-block"),
  }
}

/** A Plan block listed under `blocks` is a Plan section, placed where the block says it goes. */
function planBlockEdits(surface: StageSurface, blocks: StageBlocks): PlanSectionEdit[] {
  if (surface !== "plan") return []
  return blocks.all
    .filter((ref) => !blocks.build.includes(ref) && !blocks.verify.includes(ref))
    .map((component) => ({ op: "component", component }))
}

/** The stage's Plan section edits; a page of the stage's own names every section itself. */
export function planSectionsOf(stage: {
  ext: Fields
  surface: StageSurface
  blocks: StageBlocks
  promptFile: string | undefined
  sources: { prompts: Record<string, FrontmatterDocument> }
}): PlanSectionEdit[] | undefined {
  const { ext, promptFile, sources } = stage
  if (typeof ext.page === "string") return undefined
  const prompt = promptFile ? sources.prompts[promptFile]?.frontmatter : null
  const edits =
    parseSectionEdits(extensionOf(prompt).sections, promptFile) ??
    parseSectionEdits(ext.sections, "factory.yaml") ??
    []
  const sections = [...edits, ...planBlockEdits(stage.surface, stage.blocks)]
  return sections.length > 0 ? sections : undefined
}

/** What a stage says that wants no page: the person reads its output. */
export const NO_PAGE = "none"

export function pageOf(
  ext: Fields,
  pages: Readonly<Record<string, string>>,
): StagePage | undefined {
  const file = textOf(ext.page)
  const text = file === undefined ? undefined : pages[file]
  return file === undefined || text === undefined ? undefined : { file, from: "factory", text }
}
