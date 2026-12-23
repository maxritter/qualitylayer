import { PROJECT_COMPONENT_KINDS } from "../design/project-components.ts"
import {
  childNodesOf,
  type DesignComponent,
  type DesignFlow,
  type DesignModel,
  type DesignScreen,
  type ScreenNode,
  type ScreenPartLink,
} from "../design/schema.ts"
import { type AddItem, definition, keyOf } from "./knowledge-catalog-item.ts"
import { record, string, strings } from "./makekit-records.ts"

type DesignCatalog = {
  model: DesignModel
  add: AddItem
  components: Map<string, DesignComponent>
  screenKinds: Map<string, string>
}
type NodeOwner = { id: string; key: string; variant?: string }

const RENDERED = new Set<string>(PROJECT_COMPONENT_KINDS)

function screenKind(screen: DesignScreen) {
  if (screen.master) return "master"
  return screen.variantOf ? "variant" : "screen"
}

function screenLink({ screenKinds }: DesignCatalog, candidate?: ScreenPartLink) {
  if (!candidate) return ""
  return candidate.variantId
    ? keyOf("variant", candidate.screenId, candidate.variantId)
    : keyOf(screenKinds.get(candidate.screenId) ?? "screen", candidate.screenId)
}

function nodeTitle({ components }: DesignCatalog, node: ScreenNode) {
  const component = node.componentId ? components.get(node.componentId) : undefined
  const authored = string(node.props?.title ?? node.props?.label ?? node.props?.text)
  return authored || component?.name || node.kind || node.id
}

function nodeText({ children: _children, slots, ...props }: ScreenNode) {
  const named = Object.entries(slots ?? {}).map(([name, list]) => [name, list.map(({ id }) => id)])
  return definition({ ...props, slots: slots ? Object.fromEntries(named) : undefined })
}

function addNode(catalog: DesignCatalog, node: ScreenNode, parent: string, owner: NodeOwner) {
  return catalog.add({
    kind: node.componentId ? "instance" : "layout",
    id: owner.id,
    fragment: owner.variant ? `${owner.variant}/${node.id}` : node.id,
    title: nodeTitle(catalog, node),
    text: nodeText(node),
    links: [
      parent,
      owner.key,
      ...(node.componentId ? [keyOf("component", node.componentId)] : []),
      screenLink(catalog, node.goesTo),
      ...Object.values(node.partLinks ?? {}).map((link) => screenLink(catalog, link)),
    ],
  })
}

function addNodes(catalog: DesignCatalog, root: ScreenNode, owner: NodeOwner) {
  const pending = [{ node: root, parent: owner.key }]
  for (let current = pending.pop(); current; current = pending.pop()) {
    const key = addNode(catalog, current.node, current.parent, owner)
    for (const child of childNodesOf(current.node).toReversed())
      pending.push({ node: child, parent: key })
  }
}

function addComponent(catalog: DesignCatalog, component: DesignComponent) {
  const { add } = catalog
  const { id, name, shadcn, props, body, drawing, variants, states, slots } = component
  const key = add({
    kind: "component",
    id,
    title: name,
    text: definition({ id, name, shadcn, props, body, drawing, variants, states, slots }),
    links: ["tokens:tokens"],
    unsupported: !RENDERED.has(shadcn),
  })
  for (const [prop, value] of Object.entries(props ?? {}))
    add({
      kind: "property",
      id,
      fragment: prop,
      title: `${name} · ${prop}`,
      text: definition(value),
      links: [key],
    })
  const labelled = [
    ...(variants ?? []).map((label) => ({ kind: "component-variant", label })),
    ...(states ?? []).map((label) => ({ kind: "state", label })),
    ...(slots ?? []).map((label) => ({ kind: "slot", label })),
  ]
  for (const { kind, label } of labelled)
    add({ kind, id, fragment: label, title: `${name} · ${label}`, text: label, links: [key] })
  if (body) addNodes(catalog, body, { id, key })
}

function addScreen(catalog: DesignCatalog, screen: DesignScreen) {
  const { add } = catalog
  const { id, name, masterId, root, variants, hotspots, master, variantOf, overrides } = screen
  const key = add({
    kind: catalog.screenKinds.get(id) ?? "screen",
    id,
    title: name,
    text: definition({
      id,
      name,
      master,
      masterId,
      root,
      variants,
      hotspots,
      variantOf,
      overrides,
    }),
    links: [masterId ?? "", variantOf ?? "", "tokens:tokens"],
  })
  addNodes(catalog, root, { id, key })
  for (const variant of variants ?? []) {
    const target = add({
      kind: "variant",
      id,
      fragment: variant.id,
      aliases: [variant.id],
      title: `${name} · ${variant.name}`,
      text: definition(variant),
      links: [key],
    })
    if (variant.root) addNodes(catalog, variant.root, { id, key: target, variant: variant.id })
  }
  for (const hotspot of hotspots ?? [])
    add({
      kind: "hotspot",
      id,
      fragment: hotspot.id,
      title: hotspot.label || hotspot.id,
      text: definition(hotspot),
      links: [key, screenLink(catalog, hotspot.goesTo)],
    })
}

function addFlow(catalog: DesignCatalog, flow: DesignFlow) {
  const raw = record(flow)
  const parent = record(raw.parent)
  const end = record(raw.end)
  const key = catalog.add({
    kind: "flow",
    id: flow.id,
    title: flow.name,
    text: definition(flow),
    links: [
      flow.parentFlowId ?? "",
      flow.branchFrom ?? string(parent.stepId),
      string(end.flowId),
      string(end.stepId),
      ...strings(raw.evidence),
      ...flow.steps.map(({ screenId }) => screenLink(catalog, { screenId })),
    ],
  })
  for (const step of flow.steps)
    catalog.add({
      kind: "flow-step",
      id: flow.id,
      fragment: step.id,
      aliases: [step.id],
      title: step.label || catalog.model.screens[step.screenId]?.name || step.id,
      text: definition(step),
      links: [key, screenLink(catalog, step)],
    })
}

export function designEntries(model: DesignModel, add: AddItem) {
  add({ kind: "tokens", id: "tokens", title: "Design tokens", text: definition(model.tokens) })
  for (const [group, value] of Object.entries(model.tokens))
    add({
      kind: "token",
      id: "tokens",
      fragment: group,
      title: group,
      text: definition(value),
      links: ["tokens:tokens"],
    })
  const screens = Object.values(model.screens)
  const catalog: DesignCatalog = {
    model,
    add,
    components: new Map(Object.values(model.components).map((item) => [item.id, item])),
    screenKinds: new Map(screens.map((screen) => [screen.id, screenKind(screen)])),
  }
  for (const component of catalog.components.values()) addComponent(catalog, component)
  for (const screen of screens) addScreen(catalog, screen)
  for (const flow of Object.values(model.flows)) addFlow(catalog, flow)
}
