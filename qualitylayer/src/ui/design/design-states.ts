// A design's screens in order, each with the states that belong to it.

import { useMemo } from "react"
import type { DesignModel, DesignScreen } from "../../core/design/schema.ts"
import { orderedScreens } from "../../core/design/screens.ts"

/** One entry of a screen's States strip. */
export type StateEntry = { name: string; screenId: string; variantId: string | null }

// A MakeKit screen that is a state of another (`variantOf`) shows on that screen's States strip, not
// as a screen of its own.
function stateParents(model: DesignModel) {
  const parents = new Map<string, string>()
  for (const screen of Object.values(model.screens)) {
    const of = (screen as DesignScreen & { variantOf?: unknown }).variantOf
    const parent = typeof of === "string" && of !== screen.id ? model.screens[of] : undefined
    if (parent && parent.master !== true && screen.master !== true)
      parents.set(screen.id, parent.id)
  }
  return parents
}

/** Default, the screen's own variants, then the screens that are states of it; each name once. */
function statesOf(model: DesignModel, base: DesignScreen, parents: Map<string, string>) {
  const entries: StateEntry[] = [
    { name: "Default", screenId: base.id, variantId: null },
    ...(base.variants ?? []).map(({ name, id }) => ({ name, screenId: base.id, variantId: id })),
  ]
  for (const screen of Object.values(model.screens)) {
    if (parents.get(screen.id) !== base.id) continue
    const rest = screen.name.startsWith(base.name)
      ? screen.name.slice(base.name.length).replace(/^\s*[–—-]\s*/, "")
      : ""
    entries.push({ name: rest || screen.name, screenId: screen.id, variantId: null })
  }
  return entries.filter((entry, at) => entries.findIndex((e) => e.name === entry.name) === at)
}

export function useDesignScreens(
  model: DesignModel | null,
  screenId: string,
  variantId: string | null,
) {
  const parents = useMemo(() => (model ? stateParents(model) : new Map<string, string>()), [model])
  const screens = useMemo(
    () => (model ? orderedScreens(model).filter((screen) => !parents.has(screen.id)) : []),
    [model, parents],
  )
  const active = model?.screens[screenId] ?? screens[0] ?? null
  const base = (active && model?.screens[parents.get(active.id) ?? ""]) || active
  const states = useMemo(
    () => (model && base ? statesOf(model, base, parents) : []),
    [model, base, parents],
  )
  const state =
    states.find((entry) => entry.screenId === active?.id && entry.variantId === variantId)?.name ??
    "Default"
  return { screens, active, base, states, state }
}
