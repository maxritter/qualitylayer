// One resolved part of a design as it is drawn, with everything inside it.

import type { ReactNode } from "react"
import type { ResolvedProjectNode } from "../../core/design/project-components.ts"
import type { ArtifactFidelity, ScreenPartLink } from "../../core/design/schema.ts"
import { validateWireframeSvg } from "../../core/design/svg-sanitize.ts"
import { layoutStyle } from "./design-styles.ts"
import { ProjectAccordion, ProjectPages, ProjectTable } from "./project-component-collections.tsx"
import { ProjectChoice, ProjectField, ProjectToggle } from "./project-component-fields.tsx"
import { ProjectMenu } from "./project-component-menu.tsx"
import { ProjectNavigation } from "./project-component-navigation.tsx"
import { ProjectOverlay } from "./project-component-overlay.tsx"
import { type ComponentPartProps, numberOf, partLabel, print } from "./project-component-parts.tsx"
import { CardDetail, PICTORIAL_VIEWS } from "./project-component-pictorials.tsx"
import { ProjectChart } from "./project-component-static.tsx"
import { ProjectCalendar } from "./project-component-surfaces.tsx"

export type RenderOptions = {
  fidelity: ArtifactFidelity
  playHotspots: boolean
  instancePath?: string
  exporting?: boolean
  onNavigate?: (link: ScreenPartLink) => void
  onSelectNode?: (nodeId: string, label: string) => void
}

type NodeProps = { part: ResolvedProjectNode; options: RenderOptions }

/** The view each component type with a value, a choice or a surface of its own draws with. */
const COMPONENT_VIEWS: readonly (readonly [
  (input: ComponentPartProps) => ReactNode,
  readonly string[],
])[] = [
  [ProjectField, ["Input", "Textarea", "InputOTP", "Combobox", "Select"]],
  [ProjectChoice, ["RadioGroup", "Checkbox", "Switch", "Slider"]],
  [ProjectToggle, ["Toggle", "ToggleGroup"]],
  [ProjectAccordion, ["Accordion", "Collapsible"]],
  [ProjectNavigation, ["NavigationMenu", "Menubar", "Sidebar", "Tabs"]],
  [ProjectMenu, ["ContextMenu", "DropdownMenu", "Command"]],
  [ProjectPages, ["Pagination", "Carousel"]],
  [ProjectCalendar, ["Calendar", "DatePicker"]],
  [
    ProjectOverlay,
    ["AlertDialog", "Dialog", "Drawer", "Sheet", "Popover", "HoverCard", "Tooltip", "Toast"],
  ],
  [ProjectChart, ["Chart"]],
  [ProjectTable, ["Table"]],
]
const VIEW_OF = new Map([
  ...PICTORIAL_VIEWS,
  ...COMPONENT_VIEWS.flatMap(([View, types]) => types.map((type) => [type, View] as const)),
])

function ComponentView(input: ComponentPartProps): ReactNode {
  const View = VIEW_OF.get(input.part.component?.shadcn ?? "")
  return View ? <View {...input} /> : null
}

function customDrawing(part: ResolvedProjectNode, fidelity: ArtifactFidelity) {
  const drawing = part.component?.drawing
  if (!drawing) return null
  const candidate =
    drawing.looks?.[part.variant] ??
    drawing.looks?.[part.state] ??
    drawing.looks?.[fidelity] ??
    drawing.svg
  const checked = validateWireframeSvg(candidate)
  if (!checked.ok) return <ComponentUnavailable part={{ ...part, status: "invalid" }} />
  return (
    <div
      className="ql-pc-drawing"
      style={drawing.width ? { maxWidth: numberOf(drawing.width, 600, 1, 2000) } : undefined}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: validated SVG element and attribute allowlist
      dangerouslySetInnerHTML={{ __html: checked.svg }}
    />
  )
}

function ComponentUnavailable({ part }: { part: ResolvedProjectNode }) {
  const ref = part.node.componentId
  return (
    <div className="ql-pc-unavailable" data-component-status={part.status}>
      <strong>{part.component?.name ?? ref ?? "Component"}</strong>
      <span>
        {part.status === "unsupported"
          ? "Preview unavailable for this component type."
          : "This component has a broken definition or reference."}
      </span>
      {ref && <small>{ref}</small>}
    </div>
  )
}

/** The parts that show words or a picture: with a link, the whole of one is what a person clicks. */
const PASSIVE_KINDS = new Set(["Text", "Alert", "AspectRatio", "Avatar"])
const LAYOUT_KINDS = new Set(["stack", "row", "grid"])

const pathOf = (part: ResolvedProjectNode) => part.instancePath.join("/")

function navigableLink({ node, link }: ResolvedProjectNode): ScreenPartLink | undefined {
  return node.goesTo ?? link ?? (node.partLinks && Object.values(node.partLinks)[0])
}

/** What a click on a part does: follow its link in play, select it otherwise. */
function pressHandler({ part, options }: NodeProps): ComponentPartProps["press"] {
  const { node, link, component } = part
  return (key, selectedLabel) => {
    const target = key ? (node.partLinks?.[key] ?? link) : navigableLink(part)
    if (options.playHotspots && target) options.onNavigate?.(target)
    else
      options.onSelectNode?.(
        part.nested ? pathOf(part) : node.id,
        selectedLabel ?? `${component?.shadcn ?? "Part"}: ${partLabel(part)}`,
      )
  }
}

function renderParts(parts: ResolvedProjectNode[], options: RenderOptions) {
  return parts.map((child) => <ProjectNode key={pathOf(child)} part={child} options={options} />)
}

function renderSlots({ part, options }: NodeProps): Record<string, ReactNode> {
  return Object.fromEntries(
    Object.entries(part.slots).map(([name, parts]) => [
      name,
      parts.length ? (
        <div key={name} className="ql-pc-slot" data-component-slot={name}>
          {renderParts(parts, options)}
        </div>
      ) : null,
    ]),
  )
}

type ContentProps = NodeProps & Pick<ComponentPartProps, "children" | "slots" | "press">

/** What a component draws: the page area, its own drawing, its authored body or the kit's view. */
function componentContent({ part, options, children, slots, press }: ContentProps): ReactNode {
  const { props, component, body } = part
  if (component?.shadcn === "Area")
    return children ?? <div className="ql-pc-area">{print(props.name, "Content")}</div>
  if (component?.shadcn === "custom") return customDrawing(part, options.fidelity)
  if (body)
    return (
      <>
        <ProjectNode part={body} options={options} />
        {Object.values(slots)}
        {children}
      </>
    )
  return (
    <ComponentView
      part={part}
      fidelity={options.fidelity}
      play={options.playHotspots}
      exporting={options.exporting}
      slots={slots}
      press={press}
    >
      {children}
    </ComponentView>
  )
}

function nodeContent(content: ContentProps): ReactNode {
  const { part, children, slots } = content
  const { node, status } = part
  if (status !== "supported") return <ComponentUnavailable part={part} />
  if (!LAYOUT_KINDS.has(node.kind ?? "") && !node.slot) return componentContent(content)
  return (
    <>
      {children}
      {Object.values(slots)}
    </>
  )
}

/** The starter kit's plain card: with nothing inside it, the whole card is one button. */
function SimpleCard({
  part,
  options,
  press,
  hotspot,
}: NodeProps & Pick<ComponentPartProps, "press"> & { hotspot: boolean }) {
  const { node, component } = part
  const label = partLabel(part)
  return (
    <button
      type="button"
      data-node-id={node.id}
      data-instance-path={pathOf(part)}
      data-focused-instance={options.instancePath === pathOf(part) ? "" : undefined}
      data-component-id={component?.id}
      data-component-kind={component?.shadcn}
      data-component-name={component?.name}
      data-part-label={label}
      className={`ql-des-card ${hotspot ? "ql-des-hotspot" : ""}`}
      style={layoutStyle(part)}
      onClick={() => press()}
    >
      <strong>{label}</strong>
      <CardDetail part={part} fidelity={options.fidelity} />
    </button>
  )
}

function partClass({ node, component }: ResolvedProjectNode, hotspot: boolean): string {
  const layout = node.kind ? `ql-des-${node.kind}` : ""
  return `ql-pc-part ${layout} ${component?.shadcn === "Card" && hotspot ? "ql-des-hotspot" : ""}`
}

export function ProjectNode({ part, options }: NodeProps) {
  const { node, component, status, variant, state, link } = part
  const kind = component?.shadcn
  const showDestination = options.playHotspots && !options.exporting
  const hotspot = showDestination && Boolean(link)
  const press = pressHandler({ part, options })
  const children = part.children.length ? renderParts(part.children, options) : undefined
  const slots = renderSlots({ part, options })
  const isSimpleCard = component?.id === "cmp_card" && !children && !Object.keys(slots).length
  if (isSimpleCard && status === "supported")
    return <SimpleCard part={part} options={options} press={press} hotspot={hotspot} />
  const content = nodeContent({ part, options, children, slots, press })
  const isLinkSurface = showDestination && PASSIVE_KINDS.has(kind ?? "") && navigableLink(part)
  return (
    <div
      data-node-id={part.nested ? pathOf(part) : node.id}
      data-instance-path={pathOf(part)}
      data-focused-instance={options.instancePath === pathOf(part) ? "" : undefined}
      data-component-id={component?.id}
      data-component-kind={kind}
      data-component-name={component?.name}
      data-component-status={status}
      data-part-label={(kind && partLabel(part)) || undefined}
      data-state={state}
      data-variant={variant}
      data-area-slot={kind === "Area" || undefined}
      className={partClass(part, hotspot)}
      style={layoutStyle(part)}
    >
      {isLinkSurface ? (
        <button className="ql-pc-link-surface ql-des-hotspot" type="button" onClick={() => press()}>
          {content}
        </button>
      ) : (
        content
      )}
    </div>
  )
}
