// The component types this product can draw, and whether one definition is complete enough for it.

import { CORE_COMPONENT_CATALOG } from "./catalog.ts"
import type { DesignComponent } from "./schema.ts"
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
/** How deep one definition may be built from others. */
export const MAX_COMPONENT_DEPTH = 32

/** The record's own entry; a name such as `constructor` never reaches an inherited member. */
export function own<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined
}

/** A model file may hold `"drawing": null`: that is none. */
const hasUsableDrawing = ({ drawing }: DesignComponent): boolean =>
  drawing ? validateWireframeSvg(drawing.svg).ok : false

export function componentSupport(component: DesignComponent): ComponentSupport {
  const { shadcn, props, body, id } = component
  if (!knownKinds.has(shadcn)) return "unsupported"
  if (!props || typeof props !== "object") return "invalid"
  if (shadcn === "composite" && !body && !starterComposites.has(id)) return "invalid"
  if (shadcn === "custom" && !hasUsableDrawing(component)) return "invalid"
  return "supported"
}
