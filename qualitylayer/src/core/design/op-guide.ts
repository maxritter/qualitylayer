// What `design apply` takes, for `design apply --help` and its refusals.

import type { DesignOp } from "./schema.ts"

/** Every operation with its fields; a new one does not compile until it is listed here. */
const FIELDS: Record<DesignOp["op"], string> = {
  addScreen: "screen {id, name, masterId?, root, variants?}",
  updateScreen: "id, patch {name?, root?, masterId?, …}",
  deleteScreen: "id",
  setMaster: "screenId, masterId (null removes it)",
  addVariant: "screenId, variant {id, name, root?, notes?} (a state of that screen)",
  setHotspot: "screenId, hotspot {id, x, y, w, h, label?, goesTo?}",
  addFlow:
    'flow {id, name, type "master|error|edge|alternative|validation", steps [{id, screenId}]}',
  updateFlow: "id, patch {name?, steps?, …}",
  deleteFlow: "id",
  addComponent: "component {id, name, shadcn, props, body?}",
  updateComponent: "id, patch",
  deleteComponent: "id",
  setTokens: "tokens, replace?",
}

export const DESIGN_OPS = Object.keys(FIELDS)

const EXAMPLE = [
  {
    op: "addScreen",
    screen: {
      id: "scr_pay",
      name: "Pay invoice",
      masterId: "scr_master",
      root: {
        id: "pay_root",
        kind: "stack",
        gap: 16,
        children: [
          { id: "pay_title", componentId: "cmp_page_header", props: { title: "Pay invoice" } },
          {
            id: "pay_send",
            componentId: "cmp_button",
            props: { label: "Pay" },
            goesTo: { screenId: "scr_home" },
          },
        ],
      },
    },
  },
  {
    op: "updateFlow",
    id: "flw_main",
    patch: {
      steps: [
        { id: "stp_1", screenId: "scr_home" },
        { id: "stp_2", screenId: "scr_pay" },
      ],
    },
  },
]

export function opsGuide(): string {
  return [
    "The file is a JSON array, applied all or nothing. Operations:",
    ...Object.entries(FIELDS).map(([op, fields]) => `  ${op}: ${fields}`),
    "A node is a layout {id, kind stack|row|grid, gap?, children} or a component {id, componentId, props, variant?, state?, goesTo? {screenId, variantId?}}. `design inspect <artifact>` lists the component ids and their props.",
    "Example:",
    JSON.stringify(EXAMPLE),
  ].join("\n")
}
