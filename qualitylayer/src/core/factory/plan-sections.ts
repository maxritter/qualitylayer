// Browser-safe Plan layout resolver shared by validation and page briefs.
// Must never import node:*, yaml, or ajv so browser UI bundles stay lean.
import {
  type ComponentRef,
  type FactoryDiagnostic,
  IMMOVABLE_PLAN_SLOTS,
  type PlanSectionEdit,
  type ResolvedPlanLayout,
  UNOMITTABLE_PLAN_SLOTS,
} from "../../factory-contracts.ts"
import {
  defaultPlanSlots,
  type MutableSlot,
  PLAN_CANONICAL_ANCHORS,
  titleForSlot,
} from "./plan-slots.ts"

const IMMOVABLE_SET: ReadonlySet<string> = new Set(IMMOVABLE_PLAN_SLOTS)
const UNOMITTABLE_SET: ReadonlySet<string> = new Set(UNOMITTABLE_PLAN_SLOTS)

function componentSlotId(ref: ComponentRef): string {
  const leaf = ref.split("/").at(-1) ?? ref
  return leaf.toLowerCase().replace(/[^a-z0-9-]+/g, "-")
}

function insertRelative(
  slots: MutableSlot[],
  entry: MutableSlot,
  anchor: { side: "after" | "before"; target: string },
): void {
  const idx = slots.findIndex((slot) => slot.id === anchor.target)
  if (idx === -1) {
    // Anchor exists in canonical cross-taskType table (e.g., bugfix plan referencing feature slot):
    // insert right before `decided-with-you` so custom content stays in the core band.
    const coreEnd = slots.findIndex((slot) => slot.id === "decided-with-you")
    slots.splice(coreEnd === -1 ? slots.length : coreEnd, 0, entry)
    return
  }
  slots.splice(anchor.side === "after" ? idx + 1 : idx, 0, entry)
}

/** The Plan's sections while the edits are applied one after another. */
type PlanDraft = {
  slots: MutableSlot[]
  /** The sections an edit can still name. */
  activeAnchors: Set<string>
  verifyProvesAcceptance: boolean
}

const newPlanDraft = (
  taskType: "feature" | "bugfix",
  verifyProvesAcceptance: boolean,
): PlanDraft => ({
  slots: defaultPlanSlots(taskType).map((slot) => ({ ...slot })),
  activeAnchors: new Set(PLAN_CANONICAL_ANCHORS),
  verifyProvesAcceptance,
})

/** Why one section edit was refused; the edit then changes nothing. */
export type PlanEditProblem = { message: string; hint?: string }

const notASection = (id: string): PlanEditProblem => ({
  message: `"${id}" is not a section at this point`,
})

/** An id already taken: canonical, live, or omitted earlier (the Plan page hides an omitted id). */
const isTaken = ({ slots, activeAnchors }: PlanDraft, id: string) =>
  PLAN_CANONICAL_ANCHORS.has(id) || activeAnchors.has(id) || slots.some((slot) => slot.id === id)

/** The first of these sections that is not there to edit or to stand beside. */
const missingSection = (
  { activeAnchors }: PlanDraft,
  ...ids: readonly string[]
): PlanEditProblem | null => {
  const missing = ids.find((id) => !activeAnchors.has(id))
  return missing === undefined ? null : notASection(missing)
}

type EditOf<Op extends PlanSectionEdit["op"]> = Extract<PlanSectionEdit, { op: Op }>

function addSection(draft: PlanDraft, edit: EditOf<"add">): PlanEditProblem | null {
  if (isTaken(draft, edit.id)) return { message: `section "${edit.id}" already exists` }
  const missing = missingSection(draft, edit.anchor.target)
  if (missing) return missing
  insertRelative(
    draft.slots,
    {
      id: edit.id,
      title: edit.title,
      builtIn: false,
      ...(edit.originFile ? { originFile: edit.originFile } : {}),
    },
    edit.anchor,
  )
  draft.activeAnchors.add(edit.id)
  return null
}

function addComponent(draft: PlanDraft, edit: EditOf<"component">): PlanEditProblem | null {
  const id = componentSlotId(edit.component)
  if (isTaken(draft, id)) {
    return { message: `component section "${id}" collides with an existing section` }
  }
  const anchor = edit.anchor ?? { side: "after" as const, target: "approach" }
  const missing = missingSection(draft, anchor.target)
  if (missing) return missing
  insertRelative(
    draft.slots,
    { id, title: edit.title ?? titleForSlot(id), builtIn: false, component: edit.component },
    anchor,
  )
  draft.activeAnchors.add(id)
  return null
}

function moveSection(draft: PlanDraft, edit: EditOf<"move">): PlanEditProblem | null {
  if (IMMOVABLE_SET.has(edit.target)) {
    return {
      message: `protected section "${edit.target}" cannot be moved`,
      hint: "Remove this move edit; human decision and runtime slots keep fixed positions.",
    }
  }
  const missing = missingSection(draft, edit.target, edit.anchor.target)
  if (missing) return missing
  if (edit.target === edit.anchor.target) {
    return { message: "a section cannot be placed beside itself" }
  }
  const existingIdx = draft.slots.findIndex((slot) => slot.id === edit.target)
  if (existingIdx !== -1) {
    const [moved] = draft.slots.splice(existingIdx, 1)
    if (moved) insertRelative(draft.slots, moved, edit.anchor)
  }
  return null
}

function omitSection(draft: PlanDraft, edit: EditOf<"omit">): PlanEditProblem | null {
  if (UNOMITTABLE_SET.has(edit.target)) {
    return {
      message: `protected section "${edit.target}" cannot be omitted`,
      hint: "Remove this omit edit; required decision and summary slots always stay.",
    }
  }
  if (edit.target === "done-means" && draft.verifyProvesAcceptance) {
    return {
      message: "done-means stays: a later stage proves its points",
      hint: "Keep done-means whenever checks, reviews, or verify stages run.",
    }
  }
  const missing = missingSection(draft, edit.target)
  if (missing) return missing
  const existing = draft.slots.find((slot) => slot.id === edit.target)
  if (existing) existing.omittedFromPrompt = true
  draft.activeAnchors.delete(edit.target)
  return null
}

/** Applies one edit to the draft, or returns why it was refused. */
function applyPlanEdit(draft: PlanDraft, edit: PlanSectionEdit): PlanEditProblem | null {
  switch (edit.op) {
    case "add":
      return addSection(draft, edit)
    case "component":
      return addComponent(draft, edit)
    case "move":
      return moveSection(draft, edit)
    default:
      return omitSection(draft, edit)
  }
}

/**
 * The problem of each refused edit, by its index in `edits`: the same rules `resolvePlanLayout`
 * applies, so the validator refuses exactly the edits the Plan page would drop.
 */
export function planEditProblems(
  edits: readonly PlanSectionEdit[],
  verifyProvesAcceptance: boolean,
): Array<PlanEditProblem & { index: number }> {
  const draft = newPlanDraft("feature", verifyProvesAcceptance)
  const problems: Array<PlanEditProblem & { index: number }> = []
  for (const [index, edit] of edits.entries()) {
    const problem = applyPlanEdit(draft, edit)
    if (problem) problems.push({ ...problem, index })
  }
  return problems
}

/**
 * Resolves the canonical Plan section order once from default order + explicit `PlanSectionEdit[]`.
 * The same order applies to sections in shared outlines and in the brief.
 */
export function resolvePlanLayout(input: {
  taskType: "feature" | "bugfix"
  edits: readonly PlanSectionEdit[]
  verifyProvesAcceptance: boolean
}): ResolvedPlanLayout {
  const draft = newPlanDraft(input.taskType, input.verifyProvesAcceptance)
  const diagnostics: FactoryDiagnostic[] = []

  for (const [index, edit] of input.edits.entries()) {
    const problem = applyPlanEdit(draft, edit)
    if (!problem) continue
    const file =
      (edit.op === "add" && edit.originFile ? edit.originFile : "stages/plan.md") +
      ` (edit ${index + 1})`
    diagnostics.push({
      severity: "error",
      code: "ql.sections",
      message: problem.message,
      file,
      ...(problem.hint ? { hint: problem.hint } : {}),
    })
  }

  return { orderedSlots: draft.slots, diagnostics }
}
