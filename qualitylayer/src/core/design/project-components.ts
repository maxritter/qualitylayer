import { CORE_COMPONENT_CATALOG } from "./catalog.ts"
import {
  childNodesOf,
  type DesignComponent,
  type DesignModel,
  type DesignScreen,
  isSafeId,
  type ScreenNode,
  type ScreenPartLink,
} from "./schema.ts"
import { validateWireframeSvg } from "./svg-sanitize.ts"

export type ComponentSupport = "supported" | "unsupported" | "invalid"

export const PROJECT_COMPONENT_KINDS = [
  "Accordion",
  "Alert",
  "AlertDialog",
  "Area",
  "AspectRatio",
  "Avatar",
  "Badge",
  "Breadcrumb",
  "Button",
  "Calendar",
  "Card",
  "Carousel",
  "Chart",
  "Checkbox",
  "Collapsible",
  "Combobox",
  "Command",
  "ContextMenu",
  "DatePicker",
  "Dialog",
  "Drawer",
  "DropdownMenu",
  "Form",
  "HoverCard",
  "Icon",
  "Input",
  "InputOTP",
  "Label",
  "Menubar",
  "NavigationMenu",
  "Pagination",
  "Popover",
  "Progress",
  "RadioGroup",
  "Select",
  "Separator",
  "Sheet",
  "Sidebar",
  "Skeleton",
  "Slider",
  "Spinner",
  "Switch",
  "Table",
  "Tabs",
  "Text",
  "Textarea",
  "Toast",
  "Toggle",
  "ToggleGroup",
  "Tooltip",
  "composite",
  "custom",
] as const

// These original starter definitions predate authored composite bodies.
const starterComposites = new Set(
  CORE_COMPONENT_CATALOG.filter((c) => c.shadcn === "composite" && !c.body).map((c) => c.id),
)
const knownKinds: ReadonlySet<string> = new Set(PROJECT_COMPONENT_KINDS)
type Properties = Record<string, unknown>

function own<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined
}

function componentSupport(component: DesignComponent): ComponentSupport {
  if (!knownKinds.has(component.shadcn)) return "unsupported"
  if (!component.props || typeof component.props !== "object") return "invalid"
  if (component.shadcn === "composite" && !component.body && !starterComposites.has(component.id))
    return "invalid"
  if (
    component.shadcn === "custom" &&
    (!component.drawing || !validateWireframeSvg(component.drawing.svg).ok)
  )
    return "invalid"
  return "supported"
}

function dataValue(context: Properties, path: string): unknown {
  let value: unknown = context
  for (const key of path.split(".")) {
    if (typeof value !== "object" || value === null) return undefined
    value = own(value as Properties, key)
  }
  return value
}

const BINDING = /\{\{\s*([\w.-]+)\s*\}\}/g

function bindValue(value: unknown, context: Properties): unknown {
  if (typeof value === "string") {
    const exact = /^\{\{\s*([\w.-]+)\s*\}\}$/.exec(value)
    if (exact?.[1]) return dataValue(context, exact[1]) ?? ""
    return value.replace(BINDING, (_match, path: string) => {
      const replacement = dataValue(context, path)
      return typeof replacement === "string" ||
        typeof replacement === "number" ||
        typeof replacement === "boolean"
        ? String(replacement)
        : ""
    })
  }
  if (Array.isArray(value)) return value.map((item) => bindValue(item, context))
  if (typeof value === "object" && value !== null)
    return boundProperties(value as Properties, context)
  return value
}

function boundProperties(props: Properties, context: Properties): Properties {
  return Object.fromEntries(
    Object.entries(props).map(([key, value]) => [key, bindValue(value, context)]),
  )
}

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

function resolveNode(node: ScreenNode, scope: RenderScope): ResolvedProjectNode {
  const component = node.componentId ? own(scope.model.components, node.componentId) : undefined
  const instancePath = [...scope.instances, node.id]
  const override = own(scope.overrides, instancePath.join("/")) ?? own(scope.overrides, node.id)
  const defaults = Object.fromEntries(
    Object.entries(component?.props ?? {}).map(([name, value]) => [name, value.default]),
  )
  const props = boundProperties({ ...defaults, ...node.props, ...override }, scope.context)
  const variant = String(override?.variant ?? node.variant ?? props.variant ?? "default")
  const state = String(override?.state ?? node.state ?? props.state ?? "default")
  const link = node.goesTo ?? scope.link
  const childScope = { ...scope, link, instances: instancePath }
  const supplied = node.slot ? own(scope.suppliedSlots, node.slot) : undefined
  if (node.slot && supplied) scope.consumedSlots?.add(node.slot)
  const children = supplied ?? (node.children ?? []).map((child) => resolveNode(child, childScope))
  const slots = Object.fromEntries(
    Object.entries(node.slots ?? {}).map(([name, contents]) => [
      name,
      Array.isArray(contents) ? contents.map((child) => resolveNode(child, childScope)) : [],
    ]),
  )
  const status = component
    ? scope.definitions.includes(component.id) || scope.definitions.length >= 32
      ? "invalid"
      : componentSupport(component)
    : node.componentId
      ? "invalid"
      : node.kind || node.slot
        ? "supported"
        : "invalid"
  const resolved: ResolvedProjectNode = {
    node,
    props,
    variant,
    state,
    link,
    component,
    status,
    children,
    slots,
    instancePath,
    ownerScreenId: scope.ownerScreenId,
    nested: scope.definitions.length > 0,
  }
  if (component?.shadcn === "Area" && scope.area) resolved.children.push(scope.area)
  if (component?.body && status === "supported") {
    const declared = Object.fromEntries(
      Object.entries(slots).filter(([name]) => component.slots?.includes(name)),
    )
    const consumedSlots = new Set<string>()
    const overrideLinks = Object.entries(node.partLinks ?? {})
    const body = resolveNode(component.body, {
      ...childScope,
      context: { ...scope.context, props },
      definitions: [...scope.definitions, component.id],
      suppliedSlots: declared,
      consumedSlots,
    })
    for (const [part, destination] of overrideLinks) {
      const target = findResolvedNode(body, part)
      if (target) target.link = destination
    }
    for (const [name, contents] of Object.entries(declared)) {
      if (!consumedSlots.has(name)) body.slots[name] = [...(body.slots[name] ?? []), ...contents]
      delete resolved.slots[name]
    }
    resolved.body = body
  }
  return resolved
}

function findResolvedNode(root: ResolvedProjectNode, id: string): ResolvedProjectNode | undefined {
  if (root.node.id === id || root.instancePath.join("/") === id) return root
  for (const child of resolvedChildren(root)) {
    const found = findResolvedNode(child, id)
    if (found) return found
  }
}

function resolvedChildren(root: ResolvedProjectNode): ResolvedProjectNode[] {
  return [...root.children, ...Object.values(root.slots).flat(), ...(root.body ? [root.body] : [])]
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

function containsNode(root: ResolvedProjectNode, sought: ResolvedProjectNode): boolean {
  return root === sought || resolvedChildren(root).some((child) => containsNode(child, sought))
}

export type ProjectComponentUse = {
  screenId: string
  variantId?: string
  ownerScreenId: string
  instancePath: readonly string[]
  origin: "direct" | "nested" | "master"
  nested: boolean
}

export function inspectProjectComponent(model: DesignModel, componentId: string) {
  const inspected = inspectDefinition(model, componentId)
  const uses: ProjectComponentUse[] = []
  for (const screen of Object.values(model.screens)) {
    for (const variantId of [undefined, ...(screen.variants ?? []).map(({ id }) => id)]) {
      const visit = (part: ResolvedProjectNode) => {
        if (part.node.componentId === componentId)
          uses.push({
            screenId: screen.id,
            variantId,
            ownerScreenId: part.ownerScreenId,
            instancePath: part.instancePath,
            nested: part.nested,
            origin: part.ownerScreenId !== screen.id ? "master" : part.nested ? "nested" : "direct",
          })
        for (const child of resolvedChildren(part)) visit(child)
      }
      visit(resolveProjectScreen(model, screen, variantId).root)
    }
  }
  return { ...inspected, uses }
}

export function inspectDefinition(model: DesignModel, componentId: string) {
  const definition = own(model.components, componentId)
  let status: ComponentSupport = definition ? componentSupport(definition) : "invalid"
  const dependencies = new Map<string, DesignComponent>()
  const issues = new Set<string>()
  const visited = new Set<string>()
  const inspect = (id: string, stack: readonly string[]) => {
    const component = own(model.components, id)
    const support =
      component && !stack.includes(id) && stack.length < 32
        ? componentSupport(component)
        : "invalid"
    if (support !== "supported") {
      issues.add(id)
      if (support === "invalid" || status === "supported") status = support
    }
    if (!component || support !== "supported" || visited.has(id)) return
    visited.add(id)
    if (component.body) {
      const walk = (node: ScreenNode) => {
        if (node.componentId) {
          const child = own(model.components, node.componentId)
          if (child && child.id !== componentId) dependencies.set(child.id, child)
          inspect(node.componentId, [...stack, id])
        }
        for (const child of childNodesOf(node)) walk(child)
      }
      walk(component.body)
    }
  }
  inspect(componentId, [])
  return { definition, status, dependencies: [...dependencies.values()], issues: [...issues] }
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
