// Browser-safe Plan layout resolver shared by validation and page briefs.
// Must never import node:*, yaml, or ajv so browser UI bundles stay lean.
import {
  type ComponentRef,
  type FactoryDiagnostic,
  IMMOVABLE_PLAN_SLOTS,
  type PlanBuiltinSlotId,
  type PlanSectionEdit,
  type ResolvedPlanLayout,
  UNOMITTABLE_PLAN_SLOTS,
} from "../../factory-contracts.ts"

export const PLAN_SLOT_TITLES: Readonly<Record<PlanBuiltinSlotId, string>> = {
  "your-turn": "Your turn",
  approve: "Approve Plan",
  "your-request": "Your request",
  summary: "Summary",
  "success-measure": "Success measure",
  interface: "Interface",
  diagrams: "Diagrams",
  "what-breaks": "What breaks",
  why: "Why",
  approach: "Approach",
  problem: "Problem",
  "rollout-and-operations": "Rollout and operations",
  "must-keep-working": "Must keep working",
  scope: "Scope",
  "first-release": "First release",
  "done-means": "Done means",
  "decided-with-you": "Decided with you",
  "decisions-made-for-you": "Decisions made for you",
  prerequisites: "Prerequisites",
  reviews: "Reviews",
  "added-while-building": "Added while building",
  technical: "Technical",
  "current-system": "Current system",
  "data-and-interfaces": "Data and interfaces",
  "engineering-decisions": "Engineering decisions",
  assumptions: "Assumptions",
  "read-the-plan": "Read the Plan",
}

const EXTRA_CANONICAL_TITLES: Readonly<Record<string, string>> = {
  later: "Later",
  launch: "Launch",
  "worth-it-when": "Worth it when",
  reference: "Reference",
  "left-to-you": "Left to you",
}

/** Complete canonical anchor set recognized across feature, bugfix, and adopted Plan schemas. */
export const PLAN_CANONICAL_ANCHORS: ReadonlySet<string> = new Set([
  ...Object.keys(PLAN_SLOT_TITLES),
  ...Object.keys(EXTRA_CANONICAL_TITLES),
])

const IMMOVABLE_SET: ReadonlySet<string> = new Set(IMMOVABLE_PLAN_SLOTS)
const UNOMITTABLE_SET: ReadonlySet<string> = new Set(UNOMITTABLE_PLAN_SLOTS)

const FEATURE_DEFAULT_ORDER: readonly string[] = [
  "your-turn",
  "approve",
  "summary",
  "success-measure",
  "interface",
  "diagrams",
  "problem",
  "done-means",
  "scope",
  "first-release",
  "approach",
  "rollout-and-operations",
  "must-keep-working",
  "later",
  "launch",
  "worth-it-when",
  "reference",
  "decided-with-you",
  "decisions-made-for-you",
  "prerequisites",
  "reviews",
  "added-while-building",
  "technical",
  "current-system",
  "data-and-interfaces",
  "engineering-decisions",
  "assumptions",
  "read-the-plan",
]

const BUGFIX_DEFAULT_ORDER: readonly string[] = [
  "your-turn",
  "approve",
  "summary",
  "what-breaks",
  "why",
  "done-means",
  "scope",
  "approach",
  "must-keep-working",
  "later",
  "reference",
  "decided-with-you",
  "decisions-made-for-you",
  "prerequisites",
  "reviews",
  "added-while-building",
  "technical",
  "current-system",
  "data-and-interfaces",
  "engineering-decisions",
  "assumptions",
  "read-the-plan",
]

type MutableSlot = {
  id: string
  title: string
  builtIn: boolean
  component?: ComponentRef
  omittedFromPrompt?: boolean
  originFile?: string
}

function titleForSlot(id: string): string {
  if (Object.hasOwn(PLAN_SLOT_TITLES, id)) return PLAN_SLOT_TITLES[id as PlanBuiltinSlotId]
  if (Object.hasOwn(EXTRA_CANONICAL_TITLES, id)) return EXTRA_CANONICAL_TITLES[id] as string
  return id
    .split("-")
    .map((part) => (part[0] ? part[0].toUpperCase() + part.slice(1) : part))
    .join(" ")
}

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

export function defaultPlanSlots(taskType: "feature" | "bugfix"): readonly MutableSlot[] {
  const order = taskType === "bugfix" ? BUGFIX_DEFAULT_ORDER : FEATURE_DEFAULT_ORDER
  return order.map((id) => ({ id, title: titleForSlot(id), builtIn: true }))
}

/** Why one section edit was refused; the edit then changes nothing. */
export type PlanEditProblem = { message: string; hint?: string }

const notASection = (id: string): PlanEditProblem => ({
  message: `"${id}" is not a section at this point`,
})

/** An id already taken: canonical, live, or omitted earlier (the Plan page hides an omitted id). */
const taken = (slots: readonly MutableSlot[], activeAnchors: ReadonlySet<string>, id: string) =>
  PLAN_CANONICAL_ANCHORS.has(id) || activeAnchors.has(id) || slots.some((slot) => slot.id === id)

/** Applies one edit to the slots and live anchors, or returns why it was refused. */
function applyPlanEdit(
  slots: MutableSlot[],
  activeAnchors: Set<string>,
  edit: PlanSectionEdit,
  verifyProvesAcceptance: boolean,
): PlanEditProblem | null {
  if (edit.op === "add") {
    if (taken(slots, activeAnchors, edit.id)) {
      return { message: `section "${edit.id}" already exists` }
    }
    if (!activeAnchors.has(edit.anchor.target)) return notASection(edit.anchor.target)
    insertRelative(
      slots,
      {
        id: edit.id,
        title: edit.title,
        builtIn: false,
        ...(edit.originFile ? { originFile: edit.originFile } : {}),
      },
      edit.anchor,
    )
    activeAnchors.add(edit.id)
    return null
  }

  if (edit.op === "component") {
    const id = componentSlotId(edit.component)
    if (taken(slots, activeAnchors, id)) {
      return { message: `component section "${id}" collides with an existing section` }
    }
    const anchor = edit.anchor ?? { side: "after" as const, target: "approach" }
    if (!activeAnchors.has(anchor.target)) return notASection(anchor.target)
    insertRelative(
      slots,
      { id, title: edit.title ?? titleForSlot(id), builtIn: false, component: edit.component },
      anchor,
    )
    activeAnchors.add(id)
    return null
  }

  if (edit.op === "move") {
    if (IMMOVABLE_SET.has(edit.target)) {
      return {
        message: `protected section "${edit.target}" cannot be moved`,
        hint: "Remove this move edit; human decision and runtime slots keep fixed positions.",
      }
    }
    if (!activeAnchors.has(edit.target)) return notASection(edit.target)
    if (!activeAnchors.has(edit.anchor.target)) return notASection(edit.anchor.target)
    if (edit.target === edit.anchor.target) {
      return { message: "a section cannot be placed beside itself" }
    }
    const existingIdx = slots.findIndex((slot) => slot.id === edit.target)
    if (existingIdx !== -1) {
      const [moved] = slots.splice(existingIdx, 1)
      if (moved) insertRelative(slots, moved, edit.anchor)
    }
    return null
  }

  if (UNOMITTABLE_SET.has(edit.target)) {
    return {
      message: `protected section "${edit.target}" cannot be omitted`,
      hint: "Remove this omit edit; required decision and summary slots always stay.",
    }
  }
  if (edit.target === "done-means" && verifyProvesAcceptance) {
    return {
      message: "done-means stays: a later stage proves its points",
      hint: "Keep done-means whenever checks, reviews, or verify stages run.",
    }
  }
  if (!activeAnchors.has(edit.target)) return notASection(edit.target)
  const existing = slots.find((slot) => slot.id === edit.target)
  if (existing) existing.omittedFromPrompt = true
  activeAnchors.delete(edit.target)
  return null
}

/**
 * The problem of each refused edit, by its index in `edits`: the same rules `resolvePlanLayout`
 * applies, so the validator refuses exactly the edits the Plan page would drop.
 */
export function planEditProblems(
  edits: readonly PlanSectionEdit[],
  verifyProvesAcceptance: boolean,
): Array<PlanEditProblem & { index: number }> {
  const slots: MutableSlot[] = defaultPlanSlots("feature").map((slot) => ({ ...slot }))
  const activeAnchors = new Set<string>(PLAN_CANONICAL_ANCHORS)
  const problems: Array<PlanEditProblem & { index: number }> = []
  for (const [index, edit] of edits.entries()) {
    const problem = applyPlanEdit(slots, activeAnchors, edit, verifyProvesAcceptance)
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
  const slots: MutableSlot[] = defaultPlanSlots(input.taskType).map((slot) => ({ ...slot }))
  const activeAnchors = new Set<string>(PLAN_CANONICAL_ANCHORS)
  const diagnostics: FactoryDiagnostic[] = []

  for (const [index, edit] of input.edits.entries()) {
    const problem = applyPlanEdit(slots, activeAnchors, edit, input.verifyProvesAcceptance)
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

  return { orderedSlots: slots, diagnostics }
}
