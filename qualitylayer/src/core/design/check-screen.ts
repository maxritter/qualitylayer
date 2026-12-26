// The deterministic rules on one screen: its nodes, its variants, its master and its way out.

import type { NewFinding } from "./findings.ts"
import { childNodesOf, type DesignModel, type DesignScreen, type ScreenNode } from "./schema.ts"

type CheckedNode = {
  node: ScreenNode
  screen: DesignScreen
  /** The component type the node draws; empty for a layout node or an unknown component. */
  kind: string
  props: Record<string, unknown>
}

type ScreenCheck = {
  model: DesignModel
  /** Whether a component and everything it is built from can be drawn. */
  isSupported: (componentId: string) => boolean
  isInFlow: boolean
}

const DIALOG_KINDS = new Set(["Dialog", "AlertDialog", "Sheet"])

function nodesOf(node: ScreenNode): ScreenNode[] {
  return [node, ...childNodesOf(node).flatMap(nodesOf)]
}

const hasOutgoingLink = (root: ScreenNode): boolean =>
  nodesOf(root).some(
    (node) => node.goesTo !== undefined || Object.keys(node.partLinks ?? {}).length > 0,
  )

function componentFindings(
  node: ScreenNode,
  screen: DesignScreen,
  { isSupported }: ScreenCheck,
): NewFinding[] {
  const id = node.componentId
  if (!id || isSupported(id)) return []
  return [
    {
      rule: "Components · Missing or unsupported definition",
      severity: "problem",
      screenId: screen.id,
      nodeId: node.id,
      message: `Check component "${id}" and its dependencies on "${screen.name}".`,
    },
  ]
}

/** Rule 2: Open Dialog, AlertDialog, or Sheet must shade the page (dim !== false) */
function dialogFindings({ node, screen, kind, props }: CheckedNode): NewFinding[] {
  if (!DIALOG_KINDS.has(kind) || props.dim !== false) return []
  return [
    {
      rule: "Rule 2 · Open dialogs shade the page",
      severity: "warning",
      screenId: screen.id,
      nodeId: node.id,
      message: `${kind} "${String(props.title ?? node.id)}" on "${screen.name}" has dim: false; Rule 2 requires dim: true.`,
      suggestedFix: `Set props.dim = true on ${node.id}`,
    },
  ]
}

const isPrimaryButton = ({ kind, props }: CheckedNode): boolean =>
  kind === "Button" && String(props.variant ?? "default") === "default"

/** Rule 3: Cancelling is never the primary button */
function cancelFindings(checked: CheckedNode): NewFinding[] {
  const { node, screen, props } = checked
  const label = String(props.label ?? "")
  if (!isPrimaryButton(checked) || !/\bcancel\b/i.test(label)) return []
  return [
    {
      rule: "Rule 3 · Cancelling is never primary",
      severity: "problem",
      screenId: screen.id,
      nodeId: node.id,
      message: `Cancel button "${label}" on "${screen.name}" uses default primary variant; use outline or destructive.`,
      suggestedFix: `Set props.variant = "outline" on ${node.id}`,
    },
  ]
}

/** Principle: at most one primary button per screen. Each variant is its own state of the screen, so
 * it counts its primary buttons on its own. */
function primaryFindings(
  checked: readonly CheckedNode[],
  screen: DesignScreen,
  variantName?: string,
): NewFinding[] {
  const primaryButtons = checked.filter(isPrimaryButton).length
  if (primaryButtons <= 1) return []
  const where = variantName ? `"${screen.name}" (${variantName})` : `"${screen.name}"`
  return [
    {
      rule: "Principle · One primary action per screen",
      severity: "warning",
      screenId: screen.id,
      message: `Screen ${where} has ${primaryButtons} primary buttons; keep at most one primary action per screen.`,
    },
  ]
}

function treeFindings(
  root: ScreenNode,
  screen: DesignScreen,
  check: ScreenCheck,
  variantName?: string,
): NewFinding[] {
  const checked = nodesOf(root).map((node): CheckedNode => {
    const component = node.componentId ? check.model.components[node.componentId] : undefined
    return { node, screen, kind: component?.shadcn ?? "", props: node.props ?? {} }
  })
  return [
    ...checked.flatMap((entry) => [
      ...componentFindings(entry.node, screen, check),
      ...dialogFindings(entry),
      ...cancelFindings(entry),
    ]),
    ...primaryFindings(checked, screen, variantName),
  ]
}

function deadEndFindings(screen: DesignScreen, master: ScreenNode | undefined): NewFinding[] {
  const roots = master ? [screen.root, master] : [screen.root]
  const leads =
    roots.some(hasOutgoingLink) || screen.hotspots?.some(({ goesTo }) => goesTo !== undefined)
  if (leads) return []
  return [
    {
      rule: "Navigation · Dead-end screen",
      severity: "idea",
      screenId: screen.id,
      message: `Screen "${screen.name}" in a flow has no outgoing link or hotspot.`,
    },
  ]
}

/** Everything the rules find on one screen, in the order a person reads it. */
export function screenFindings(screen: DesignScreen, check: ScreenCheck): NewFinding[] {
  const master = screen.masterId ? check.model.screens[screen.masterId]?.root : undefined
  return [
    ...(master ? nodesOf(master) : []).flatMap((node) => componentFindings(node, screen, check)),
    ...treeFindings(screen.root, screen, check),
    ...(screen.variants ?? []).flatMap(({ root, name }) =>
      root ? treeFindings(root, screen, check, name) : [],
    ),
    ...(check.isInFlow ? deadEndFindings(screen, master) : []),
  ]
}
