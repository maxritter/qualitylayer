// A screen as it is drawn: every part with its component, properties and link, inside its master.

import { boundProperties, type Properties } from "./bound-props.ts"
import {
  type ComponentSupport,
  componentSupport,
  MAX_COMPONENT_DEPTH,
  own,
} from "./component-support.ts"
import type {
  DesignComponent,
  DesignModel,
  DesignScreen,
  ScreenNode,
  ScreenPartLink,
} from "./schema.ts"

export type ResolvedProjectNode = {
  node: ScreenNode
  component?: DesignComponent
  status: ComponentSupport
  props: Properties
  variant: string
  state: string
  link?: ScreenPartLink
  children: ResolvedProjectNode[]
  slots: Record<string, ResolvedProjectNode[]>
  body?: ResolvedProjectNode
  ownerScreenId: string
  instancePath: readonly string[]
  nested: boolean
}

type RenderScope = {
  model: DesignModel
  context: Properties
  ownerScreenId: string
  overrides?: DesignScreen["overrides"]
  instances: readonly string[]
  definitions: readonly string[]
  link?: ScreenPartLink
  area?: ResolvedProjectNode
  suppliedSlots?: ResolvedProjectNode["slots"]
  consumedSlots?: Set<string>
}

type NodeLook = Pick<ResolvedProjectNode, "props" | "variant" | "state">

function resolveLook(
  node: ScreenNode,
  component: DesignComponent | undefined,
  scope: RenderScope,
): NodeLook {
  const path = [...scope.instances, node.id].join("/")
  const override = own(scope.overrides, path) ?? own(scope.overrides, node.id)
  const defaults = Object.fromEntries(
    Object.entries(component?.props ?? {}).map(([name, value]) => [name, value.default]),
  )
  const props = boundProperties({ ...defaults, ...node.props, ...override }, scope.context)
  return {
    props,
    variant: String(override?.variant ?? node.variant ?? props.variant ?? "default"),
    state: String(override?.state ?? node.state ?? props.state ?? "default"),
  }
}

function resolveStatus(
  node: ScreenNode,
  component: DesignComponent | undefined,
  { definitions }: RenderScope,
): ComponentSupport {
  if (component) {
    const tooDeep = definitions.includes(component.id) || definitions.length >= MAX_COMPONENT_DEPTH
    return tooDeep ? "invalid" : componentSupport(component)
  }
  return !node.componentId && (node.kind || node.slot) ? "supported" : "invalid"
}

/** The node's own children, or what the component around it was given for this slot. */
function resolveChildren(
  node: ScreenNode,
  scope: RenderScope,
  childScope: RenderScope,
): ResolvedProjectNode[] {
  const supplied = node.slot ? own(scope.suppliedSlots, node.slot) : undefined
  if (node.slot && supplied) {
    scope.consumedSlots?.add(node.slot)
    return supplied
  }
  return (node.children ?? []).map((child) => resolveNode(child, childScope))
}

function resolveSlots(node: ScreenNode, childScope: RenderScope): ResolvedProjectNode["slots"] {
  return Object.fromEntries(
    Object.entries(node.slots ?? {}).map(([name, contents]) => [
      name,
      Array.isArray(contents) ? contents.map((child) => resolveNode(child, childScope)) : [],
    ]),
  )
}

/** The component's authored body, with this use's properties, links and slots in it. A slot the body
 * places leaves the node; one it declares and never places goes to the body's own slots. */
function resolveBody(
  resolved: ResolvedProjectNode,
  component: DesignComponent,
  bodyRoot: ScreenNode,
  childScope: RenderScope,
): ResolvedProjectNode {
  const { node, props, slots } = resolved
  const declared = Object.fromEntries(
    Object.entries(slots).filter(([name]) => component.slots?.includes(name)),
  )
  const consumedSlots = new Set<string>()
  const body = resolveNode(bodyRoot, {
    ...childScope,
    context: { ...childScope.context, props },
    definitions: [...childScope.definitions, component.id],
    suppliedSlots: declared,
    consumedSlots,
  })
  for (const [part, destination] of Object.entries(node.partLinks ?? {})) {
    const target = findResolvedNode(body, part)
    if (target) target.link = destination
  }
  for (const [name, contents] of Object.entries(declared)) {
    if (!consumedSlots.has(name)) body.slots[name] = [...(body.slots[name] ?? []), ...contents]
    delete slots[name]
  }
  return body
}

function resolveNode(node: ScreenNode, scope: RenderScope): ResolvedProjectNode {
  const component = node.componentId ? own(scope.model.components, node.componentId) : undefined
  const instancePath = [...scope.instances, node.id]
  const link = node.goesTo ?? scope.link
  const childScope = { ...scope, link, instances: instancePath }
  const resolved: ResolvedProjectNode = {
    node,
    ...resolveLook(node, component, scope),
    link,
    component,
    status: resolveStatus(node, component, scope),
    children: resolveChildren(node, scope, childScope),
    slots: resolveSlots(node, childScope),
    instancePath,
    ownerScreenId: scope.ownerScreenId,
    nested: scope.definitions.length > 0,
  }
  if (component?.shadcn === "Area" && scope.area) resolved.children.push(scope.area)
  if (component?.body && resolved.status === "supported")
    resolved.body = resolveBody(resolved, component, component.body, childScope)
  return resolved
}

function findResolvedNode(root: ResolvedProjectNode, id: string): ResolvedProjectNode | undefined {
  if (root.node.id === id || root.instancePath.join("/") === id) return root
  for (const child of resolvedChildren(root)) {
    const found = findResolvedNode(child, id)
    if (found) return found
  }
}

export function resolvedChildren(root: ResolvedProjectNode): ResolvedProjectNode[] {
  return [...root.children, ...Object.values(root.slots).flat(), ...(root.body ? [root.body] : [])]
}

function containsNode(root: ResolvedProjectNode, sought: ResolvedProjectNode): boolean {
  return root === sought || resolvedChildren(root).some((child) => containsNode(child, sought))
}

export function resolveProjectScreen(
  model: DesignModel,
  screen: DesignScreen,
  variantId?: string | null,
) {
  const variant = screen.variants?.find((candidate) => candidate.id === variantId)
  const scope: RenderScope = {
    model,
    ownerScreenId: screen.id,
    context: model.fixtures,
    definitions: [],
    instances: [],
    overrides: screen.overrides,
  }
  let root = resolveNode(variant?.root ?? screen.root, scope)
  let masterId = screen.masterId
  const seen = new Set([screen.id])
  let masterIssue: string | undefined
  while (masterId) {
    const master = own(model.screens, masterId)
    if (!master || seen.has(masterId)) {
      masterIssue = masterId
      break
    }
    seen.add(masterId)
    const previous = root
    root = resolveNode(master.root, {
      ...scope,
      ownerScreenId: master.id,
      area: previous,
      overrides: { ...master.overrides, ...scope.overrides },
    })
    if (!containsNode(root, previous)) root.children.push(previous)
    masterId = master.masterId
  }
  return { root, masterIssue }
}
