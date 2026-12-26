// Reference and safety checks on a whole DesignModel. Browser-safe, like the schema it reads.

import {
  childNodesOf,
  type DesignComponent,
  type DesignFlow,
  type DesignModel,
  type DesignScreen,
  isSafeId,
  type ScreenNode,
  type ScreenPartLink,
  type ValidationIssue,
} from "./schema.ts"
import { validateWireframeSvg } from "./svg-sanitize.ts"

/** Whether an entry has a safe id and is stored under exactly that id. */
const isStoredUnderOwnId = (key: string, id: unknown): boolean =>
  isSafeId(key) && isSafeId(id) && key === id

function svgIssues(path: string, svg: string): ValidationIssue[] {
  const check = validateWireframeSvg(svg)
  return check.ok ? [] : [{ path, message: check.reason }]
}

function componentIssues(key: string, component: DesignComponent): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const { id, drawing } = component
  if (!isStoredUnderOwnId(key, id)) {
    issues.push({ path: `components/${key}`, message: `invalid component id "${id}"` })
  }
  if (!drawing) return issues
  issues.push(...svgIssues(`components/${id}.drawing.svg`, drawing.svg))
  for (const [look, svg] of Object.entries(drawing.looks ?? {})) {
    issues.push(...svgIssues(`components/${id}.drawing.looks.${look}`, svg))
  }
  return issues
}

function detectMasterCycle(startId: string, screens: Record<string, DesignScreen>): string | null {
  const seen = new Set<string>([startId])
  let cur = screens[startId]?.masterId
  while (cur !== undefined) {
    if (seen.has(cur)) return `cyclic masterId chain involving "${cur}"`
    seen.add(cur)
    if (screens[cur] === undefined) return `dangling masterId "${cur}"`
    cur = screens[cur]?.masterId
  }
  return null
}

function masterIssue(screen: DesignScreen, screens: Record<string, DesignScreen>): string | null {
  if (screen.masterId === undefined) return null
  if (!isSafeId(screen.masterId)) return `invalid masterId "${screen.masterId}"`
  return detectMasterCycle(screen.id, screens)
}

function nodeLinks(node: ScreenNode): ScreenPartLink[] {
  return [
    ...(node.goesTo ? [node.goesTo] : []),
    ...Object.values(node.partLinks ?? {}),
    ...childNodesOf(node).flatMap(nodeLinks),
  ]
}

/** Every link a screen draws: on its nodes, in its variants and from its hotspots. */
function screenLinks({ root, variants, hotspots }: DesignScreen): ScreenPartLink[] {
  // A design's JSON may say `null` for a list it does not have.
  return [
    ...nodeLinks(root),
    ...(variants ?? []).flatMap((variant) => (variant.root ? nodeLinks(variant.root) : [])),
    ...(hotspots ?? []).flatMap(({ goesTo }) => (goesTo ? [goesTo] : [])),
  ]
}

function screenIssues(key: string, screen: DesignScreen, model: DesignModel): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (!isStoredUnderOwnId(key, screen.id)) {
    issues.push({ path: `screens/${key}`, message: `invalid screen id "${screen.id}"` })
  }
  const master = masterIssue(screen, model.screens)
  if (master !== null) issues.push({ path: `screens/${screen.id}.masterId`, message: master })
  for (const { screenId } of screenLinks(screen)) {
    if (model.screens[screenId] !== undefined) continue
    issues.push({
      path: `screens/${screen.id}`,
      message: `dangling screen link target "${screenId}"`,
    })
  }
  return issues
}

function flowIssues(key: string, flow: DesignFlow, model: DesignModel): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (!isStoredUnderOwnId(key, flow.id)) {
    issues.push({ path: `flows/${key}`, message: `invalid flow id "${flow.id}"` })
  }
  if (flow.parentFlowId !== undefined && model.flows[flow.parentFlowId] === undefined) {
    issues.push({
      path: `flows/${flow.id}.parentFlowId`,
      message: `dangling parentFlowId "${flow.parentFlowId}"`,
    })
  }
  for (const step of flow.steps) {
    if (model.screens[step.screenId] !== undefined) continue
    issues.push({
      path: `flows/${flow.id}.steps.${step.id}`,
      message: `dangling flow step screenId "${step.screenId}"`,
    })
  }
  return issues
}

/** Validate IDs, master/screen/flow references, and custom SVG safety across a DesignModel. */
export function validateDesignModel(model: DesignModel): ValidationIssue[] {
  return [
    ...Object.entries(model.components).flatMap(([key, comp]) => componentIssues(key, comp)),
    ...Object.entries(model.screens).flatMap(([key, screen]) => screenIssues(key, screen, model)),
    ...Object.entries(model.flows).flatMap(([key, flow]) => flowIssues(key, flow, model)),
  ]
}
