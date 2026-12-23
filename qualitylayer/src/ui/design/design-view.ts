// What a structured design's viewer shows: the model as it changes and the place an address names.

import { useEffect, useRef, useState } from "react"
import type { DesignModel } from "../../core/design/schema.ts"
import type { ProductDesignClient } from "../api-product.ts"

export type DesignViewTab = "screen" | "flow" | "components" | "checks"

export function useDesignModel({
  projectId,
  artifactName,
  initialModel,
  client,
  revision,
}: {
  projectId: string
  artifactName: string
  initialModel: DesignModel | undefined
  client: ProductDesignClient
  revision: string | number | undefined
}) {
  const [model, setModel] = useState<DesignModel | null>(initialModel ?? null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const shown = useRef(model)
  shown.current = model
  // biome-ignore lint/correctness/useExhaustiveDependencies: another revision or attempt is what reads it again
  useEffect(() => {
    if (initialModel !== undefined) {
      setModel(initialModel)
      return
    }
    let live = true
    client
      .getDesign(projectId, artifactName)
      .then((res) => {
        if (!live) return
        setModel(res.model)
        setError(null)
      })
      .catch((cause: unknown) => {
        // A change that cannot be read yet keeps the design that is shown.
        if (!live || shown.current) return
        setError(cause instanceof Error ? cause.message : String(cause))
      })
    return () => {
      live = false
    }
  }, [projectId, artifactName, initialModel, client, revision, attempt])
  const retry = () => {
    setError(null)
    setAttempt((n) => n + 1)
  }
  return { model, error, retry }
}

type Place = {
  tab: DesignViewTab
  screenId: string
  variantId: string | null
  /** The component instance an address points into. */
  instancePath?: string
  /** One flow opened by its address; every flow when absent. */
  flowId?: string
  /** What the address named and the design does not have. */
  missing?: string
}

const FIRST: Place = { tab: "screen", screenId: "", variantId: null }

/** Where `flow:<id>` or `screen:<id>:<variant>:<instance>` leads; null when it names no place. */
function placeAt(model: DesignModel, section: string): Place | null {
  const [kind, id = "", variant, instance] = section.split(":")
  if (kind === "flow") {
    const known = Object.hasOwn(model.flows, id)
    return {
      ...FIRST,
      tab: "flow",
      ...(known ? { flowId: id } : {}),
      ...(id && !known ? { missing: "This flow is unavailable." } : {}),
    }
  }
  if (kind !== "screen") return null
  const screen = Object.hasOwn(model.screens, id) ? model.screens[id] : undefined
  if (!screen) return { ...FIRST, instancePath: instance, missing: "This screen is unavailable." }
  const known = !variant || screen.variants?.some((item) => item.id === variant)
  return {
    tab: "screen",
    screenId: screen.id,
    variantId: variant && known ? variant : null,
    instancePath: instance,
    ...(known ? {} : { missing: "This screen variant is unavailable." }),
  }
}

export function useDesignPlace(model: DesignModel | null, section: string | undefined) {
  const [place, setPlace] = useState<Place>(FIRST)
  useEffect(() => {
    const at = model && section ? placeAt(model, section) : null
    if (at) setPlace(at)
  }, [model, section])
  return {
    place,
    /** A view chosen in the bar leaves an address that led nowhere behind. */
    openTab: (tab: DesignViewTab) =>
      setPlace(({ screenId, variantId, instancePath }) => ({
        tab,
        screenId,
        variantId,
        instancePath,
      })),
    openScreen: (screenId: string, variantId: string | null = null, instancePath?: string) =>
      setPlace({ tab: "screen", screenId, variantId, instancePath }),
  }
}

/** The flow an address opened with the flows that branch from it; every flow without one. */
export function flowsFrom(model: DesignModel, flowId: string | undefined): DesignModel {
  if (!flowId) return model
  const allowed = new Set([flowId])
  for (let size = 0; size !== allowed.size; ) {
    size = allowed.size
    for (const flow of Object.values(model.flows))
      if (flow.parentFlowId && allowed.has(flow.parentFlowId)) allowed.add(flow.id)
  }
  return {
    ...model,
    flows: Object.fromEntries(Object.entries(model.flows).filter(([id]) => allowed.has(id))),
  }
}
