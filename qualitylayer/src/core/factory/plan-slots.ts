// The sections a Plan has before a factory edits them: their ids, titles and default order.
// Browser-safe, as `plan-sections.ts` is: never import node:*, yaml, or ajv.
import type { ComponentRef, PlanBuiltinSlotId } from "../../factory-contracts.ts"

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

export type MutableSlot = {
  id: string
  title: string
  builtIn: boolean
  component?: ComponentRef
  omittedFromPrompt?: boolean
  originFile?: string
}

export function titleForSlot(id: string): string {
  if (Object.hasOwn(PLAN_SLOT_TITLES, id)) return PLAN_SLOT_TITLES[id as PlanBuiltinSlotId]
  if (Object.hasOwn(EXTRA_CANONICAL_TITLES, id)) return EXTRA_CANONICAL_TITLES[id] as string
  return id
    .split("-")
    .map((part) => (part[0] ? part[0].toUpperCase() + part.slice(1) : part))
    .join(" ")
}

export function defaultPlanSlots(taskType: "feature" | "bugfix"): readonly MutableSlot[] {
  const order = taskType === "bugfix" ? BUGFIX_DEFAULT_ORDER : FEATURE_DEFAULT_ORDER
  return order.map((id) => ({ id, title: titleForSlot(id), builtIn: true }))
}
