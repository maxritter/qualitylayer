// What a project's own components are made of and where its screens use them.

import type { Properties } from "./bound-props.ts"
import {
  type ComponentSupport,
  componentSupport,
  MAX_COMPONENT_DEPTH,
  own,
} from "./component-support.ts"
import {
  type ResolvedProjectNode,
  resolvedChildren,
  resolveProjectScreen,
} from "./resolve-screen.ts"
import {
  childNodesOf,
  type DesignComponent,
  type DesignModel,
  isSafeId,
  type ScreenNode,
} from "./schema.ts"

export { PROJECT_COMPONENT_KINDS } from "./component-support.ts"
export { type ResolvedProjectNode, resolveProjectScreen } from "./resolve-screen.ts"

export type ProjectComponentUse = {
  screenId: string
  variantId?: string
  ownerScreenId: string
  instancePath: readonly string[]
  origin: "direct" | "nested" | "master"
  nested: boolean
}

const withParts = (part: ResolvedProjectNode): ResolvedProjectNode[] => [
  part,
  ...resolvedChildren(part).flatMap(withParts),
]

function originOf(part: ResolvedProjectNode, screenId: string): ProjectComponentUse["origin"] {
  if (part.ownerScreenId !== screenId) return "master"
  return part.nested ? "nested" : "direct"
}

export function inspectProjectComponent(model: DesignModel, componentId: string) {
  const uses: ProjectComponentUse[] = []
  for (const screen of Object.values(model.screens)) {
    for (const variantId of [undefined, ...(screen.variants ?? []).map(({ id }) => id)]) {
      const parts = withParts(resolveProjectScreen(model, screen, variantId).root)
      for (const part of parts.filter(({ node }) => node.componentId === componentId))
        uses.push({
          screenId: screen.id,
          variantId,
          ownerScreenId: part.ownerScreenId,
          instancePath: part.instancePath,
          nested: part.nested,
          origin: originOf(part, screen.id),
        })
    }
  }
  return { ...inspectDefinition(model, componentId), uses }
}

/** What following one definition through everything it is built from has shown so far. */
type Inspection = {
  model: DesignModel
  componentId: string
  status: ComponentSupport
  dependencies: Map<string, DesignComponent>
  issues: Set<string>
  visited: Set<string>
}

function inspectComponent(found: Inspection, id: string, stack: readonly string[]): void {
  const component = own(found.model.components, id)
  const followable = component && !stack.includes(id) && stack.length < MAX_COMPONENT_DEPTH
  const support = followable ? componentSupport(component) : "invalid"
  if (support !== "supported") {
    found.issues.add(id)
    if (support === "invalid" || found.status === "supported") found.status = support
    return
  }
  if (found.visited.has(id)) return
  found.visited.add(id)
  if (component?.body) inspectBody(found, component.body, [...stack, id])
}

function inspectBody(found: Inspection, node: ScreenNode, stack: readonly string[]): void {
  if (node.componentId) {
    const child = own(found.model.components, node.componentId)
    if (child && child.id !== found.componentId) found.dependencies.set(child.id, child)
    inspectComponent(found, node.componentId, stack)
  }
  for (const child of childNodesOf(node)) inspectBody(found, child, stack)
}

export function inspectDefinition(model: DesignModel, componentId: string) {
  const definition = own(model.components, componentId)
  const found: Inspection = {
    model,
    componentId,
    status: definition ? componentSupport(definition) : "invalid",
    dependencies: new Map(),
    issues: new Set(),
    visited: new Set(),
  }
  inspectComponent(found, componentId, [])
  return {
    definition,
    status: found.status,
    dependencies: [...found.dependencies.values()],
    issues: [...found.issues],
  }
}

export function insertProjectComponent(
  model: DesignModel,
  componentId: string,
  nodeId: string,
  options: { variant?: string; state?: string; props?: Properties } = {},
): ScreenNode | null {
  const { status, definition } = inspectDefinition(model, componentId)
  if (status !== "supported" || !definition || !isSafeId(nodeId)) return null
  const { variant, state, props } = options
  if (variant && variant !== "default" && !definition.variants?.includes(variant)) return null
  if (state && state !== "default" && !definition.states?.includes(state)) return null
  const localProps = { ...props }
  if (variant) localProps.variant = variant
  if (state) localProps.state = state
  return { id: nodeId, componentId, props: localProps }
}
