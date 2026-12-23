// The order a design's screens are shown in, everywhere: as its main flow visits them.

import type { DesignFlow, DesignModel, DesignScreen } from "./schema.ts"

const isMain = (flow: DesignFlow) => flow.type === "master" && flow.parentFlowId === undefined

/** The screens, without masters: the main flow's steps first, then the other flows', then the rest. */
export function orderedScreens(model: DesignModel): DesignScreen[] {
  const flows = Object.values(model.flows)
  const visited = [...flows.filter(isMain), ...flows.filter((flow) => !isMain(flow))].flatMap(
    (flow) => flow.steps.map((step) => step.screenId),
  )
  return [...new Set([...visited, ...Object.keys(model.screens)])].flatMap((id) => {
    const screen = model.screens[id]
    return screen && screen.master !== true ? [screen] : []
  })
}

/** The screen and variant a `screen:<id>[:<variant>]` address names, as the App's links write it. */
export function screenAddress(section: string): { screenId: string; variantId?: string } | null {
  const [kind, screenId, variantId] = section.split(":")
  if (kind !== "screen" || !screenId) return null
  return { screenId, ...(variantId ? { variantId } : {}) }
}
