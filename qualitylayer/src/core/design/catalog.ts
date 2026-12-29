// Core 22-part starter component catalog (shadcn + composites + Area + Icon).
// Pure browser-safe definitions so both core init and UI ComponentInspector share one source of truth.

import type { DesignComponent } from "./schema.ts"

export const CORE_COMPONENT_CATALOG: readonly DesignComponent[] = [
  {
    id: "cmp_button",
    name: "Button",
    shadcn: "Button",
    props: {
      label: { type: "string", default: "Button" },
      variant: {
        type: "enum",
        default: "default",
        values: ["default", "secondary", "outline", "ghost", "destructive", "link"],
      },
      icon: { type: "string", default: "" },
      fullWidth: { type: "boolean", default: false },
    },
    variants: ["default", "secondary", "outline", "ghost", "destructive", "link"],
    states: ["default", "hover", "disabled", "loading"],
  },
  {
    id: "cmp_input",
    name: "Input",
    shadcn: "Input",
    props: {
      label: { type: "string", default: "Label" },
      placeholder: { type: "string", default: "" },
      value: { type: "string", default: "" },
    },
    variants: ["default"],
    states: ["default", "focus", "error", "disabled"],
  },
  {
    id: "cmp_textarea",
    name: "Textarea",
    shadcn: "Textarea",
    props: {
      label: { type: "string", default: "Notes" },
      placeholder: { type: "string", default: "" },
      value: { type: "string", default: "" },
    },
    variants: ["default"],
    states: ["default", "focus", "error", "disabled"],
  },
  {
    id: "cmp_select",
    name: "Select",
    shadcn: "Select",
    props: {
      label: { type: "string", default: "Select" },
      placeholder: { type: "string", default: "Choose…" },
      value: { type: "string", default: "" },
    },
    variants: ["default"],
    states: ["default", "open", "disabled"],
  },
  {
    id: "cmp_checkbox",
    name: "Checkbox",
    shadcn: "Checkbox",
    props: {
      label: { type: "string", default: "Option" },
      checked: { type: "boolean", default: false },
    },
    variants: ["default"],
    states: ["default", "disabled"],
  },
  {
    id: "cmp_switch",
    name: "Switch",
    shadcn: "Switch",
    props: {
      label: { type: "string", default: "Enabled" },
      checked: { type: "boolean", default: false },
    },
    variants: ["default"],
    states: ["default", "disabled"],
  },
  {
    id: "cmp_card",
    name: "Card",
    shadcn: "Card",
    props: {
      title: { type: "string", default: "Card" },
      description: { type: "string", default: "" },
    },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_tabs",
    name: "Tabs",
    shadcn: "Tabs",
    props: {
      tabs: { type: "string", default: "Overview, Details" },
      active: { type: "string", default: "Overview" },
      icons: { type: "string", default: "" },
    },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_dialog",
    name: "Dialog",
    shadcn: "Dialog",
    props: {
      title: { type: "string", default: "Confirm" },
      description: { type: "string", default: "" },
      primary: { type: "string", default: "Confirm" },
      secondary: { type: "string", default: "Cancel" },
      dim: { type: "boolean", default: true },
    },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_sheet",
    name: "Sheet",
    shadcn: "Sheet",
    props: {
      title: { type: "string", default: "Details" },
      side: { type: "enum", default: "right", values: ["right", "left", "bottom"] },
      dim: { type: "boolean", default: true },
    },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_badge",
    name: "Badge",
    shadcn: "Badge",
    props: {
      label: { type: "string", default: "Badge" },
      variant: {
        type: "enum",
        default: "default",
        values: ["default", "secondary", "outline", "destructive"],
      },
    },
    variants: ["default", "secondary", "outline", "destructive"],
    states: ["default"],
  },
  {
    id: "cmp_avatar",
    name: "Avatar",
    shadcn: "Avatar",
    props: {
      name: { type: "string", default: "Name" },
      size: { type: "enum", default: "sm", values: ["sm", "md", "lg"] },
    },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_nav_menu",
    name: "Navigation menu",
    shadcn: "NavigationMenu",
    props: {
      items: { type: "string", default: "First, Second, Third" },
      active: { type: "string", default: "First" },
      icons: { type: "string", default: "" },
      orientation: { type: "enum", default: "horizontal", values: ["horizontal", "vertical"] },
    },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_text",
    name: "Text",
    shadcn: "Text",
    props: {
      text: { type: "string", default: "Heading" },
      size: { type: "enum", default: "base", values: ["xs", "sm", "base", "lg", "xl", "2xl"] },
    },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_image",
    name: "Image",
    shadcn: "AspectRatio",
    props: {
      label: { type: "string", default: "Photo" },
      ratio: { type: "string", default: "16/10" },
    },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_area",
    name: "Area",
    shadcn: "Area",
    props: { name: { type: "string", default: "content" } },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_icon",
    name: "Icon",
    shadcn: "Icon",
    props: {
      name: { type: "string", default: "circle" },
      label: { type: "string", default: "" },
      size: { type: "number", default: 16 },
    },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_app_header",
    name: "App header",
    shadcn: "composite",
    props: { title: { type: "string", default: "Product" } },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_page_header",
    name: "Page header",
    shadcn: "composite",
    props: {
      title: { type: "string", default: "Page title" },
      subtitle: { type: "string", default: "" },
    },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_empty_state",
    name: "Empty state",
    shadcn: "composite",
    props: {
      title: { type: "string", default: "Nothing here yet" },
      description: { type: "string", default: "" },
      action: { type: "string", default: "Reset" },
    },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_list_row",
    name: "List row",
    shadcn: "composite",
    props: {
      title: { type: "string", default: "Item" },
      meta: { type: "string", default: "" },
      trailing: { type: "string", default: "" },
    },
    variants: ["default"],
    states: ["default"],
  },
  {
    id: "cmp_summary_panel",
    name: "Summary panel",
    shadcn: "composite",
    props: {
      title: { type: "string", default: "Summary" },
      total: { type: "string", default: "Total" },
      action: { type: "string", default: "Action" },
    },
    variants: ["default"],
    states: ["default"],
  },
]

export function coreCatalogMap(): Record<string, DesignComponent> {
  return Object.fromEntries(CORE_COMPONENT_CATALOG.map((c) => [c.id, structuredClone(c)]))
}
