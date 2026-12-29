import { useEffect, useState } from "react"
import { ownValue } from "../core/own-value.ts"
import {
  type FactoryBrowserApi,
  type FactorySpec,
  STANDARD_FACTORY_ID,
} from "../factory-contracts.ts"

import { factoryLabel } from "./factory/factory-helpers.ts"

type Catalog = Awaited<ReturnType<FactoryBrowserApi["list"]>>
type Detail = Awaited<ReturnType<FactoryBrowserApi["get"]>> & { overlayRevision?: string }

/** The repository's factories; undefined while they are read, null when they could not be. */
function useFactoryCatalog(api: FactoryBrowserApi, project: string | null, checkout?: string) {
  const [list, setList] = useState<{
    project: string
    checkout?: string
    catalog: Catalog | null
  }>()
  useEffect(() => {
    if (!project) return
    let active = true
    const settle = (catalog: Catalog | null) => {
      if (active) setList({ project, checkout, catalog })
    }
    void api.list(project, checkout).then(settle, () => settle(null))
    return () => {
      active = false
    }
  }, [api, project, checkout])
  return list && list.project === project && list.checkout === checkout ? list.catalog : undefined
}

/** One factory of that catalog; undefined while it is read, null when it could not be. */
function useFactoryDetail(
  api: FactoryBrowserApi,
  project: string | null,
  catalog: Catalog | null | undefined,
  id: string,
) {
  const [loaded, setLoaded] = useState<{ catalog: Catalog; id: string; detail: Detail | null }>()
  useEffect(() => {
    if (!project || !catalog || !id) return
    let active = true
    const settle = (detail: Detail | null) => {
      if (active) setLoaded({ catalog, id, detail })
    }
    void api
      .get({ projectId: project, checkoutId: catalog.checkoutId, factoryId: id })
      .then(settle, () => settle(null))
    return () => {
      active = false
    }
  }, [api, project, catalog, id])
  return loaded && loaded.catalog === catalog && loaded.id === id ? loaded.detail : undefined
}

type FactoryUse = {
  /** A review's own factories start only when one is chosen; there is no default among them. */
  kind?: "task" | "review"
  /** The factory the card was opened for, named before a repository is chosen. */
  opened?: { id: string; name: string } | null
}

export function useTaskFactory(
  api: FactoryBrowserApi,
  project: string | null,
  choice: string,
  checkout?: string,
  { kind = "task", opened }: FactoryUse = {},
) {
  const catalog = useFactoryCatalog(api, project, checkout)
  const entries =
    catalog?.factories.filter((entry) => entry.kind === kind && !entry.background) ?? []
  const defaultId = catalog?.defaultFactory || STANDARD_FACTORY_ID
  const id = choice || (kind === "task" ? defaultId : "")
  const detail = useFactoryDetail(api, project, catalog, id)
  const name = (key: string) => {
    if (key === STANDARD_FACTORY_ID) return "Standard"
    const entry = entries.find((each) => each.id === key)
    if (entry) return factoryLabel(entry)
    return key === opened?.id ? opened.name : key
  }
  return { catalog, detail, entries, id, defaultId, name, defaultName: name(defaultId) }
}

type Gate = FactorySpec["blueprint"]["stages"][string]["gates"][string]
type Param = string | boolean | number | undefined

/** Whether this gate stops for the person with these parameters. */
export function waitsForPerson(gate: Gate, value: (key: string) => Param) {
  if (gate.kind !== "approve") return false
  const isPlan = gate.id === "plan"
  if (value("finalApproval") === "skip" && (gate.final || isPlan)) return false
  if (isPlan && value("planApproval") === "skip") return false
  const condition = gate.skipWhen
  if (!condition) return true
  const actual = value(condition.param)
  return "is" in condition ? actual !== condition.is : !condition.in.some((v) => v === actual)
}

/** Whether the factory's own parameters skip this approval. */
export function approvalSkipped(spec: FactorySpec, gate: Gate): boolean {
  if (spec.background) return gate.kind === "approve"
  return gate.kind === "approve" && !waitsForPerson(gate, (key) => spec.parameters[key]?.default)
}

type Params = Record<string, string | boolean | number>

/** How often a stage stops for the person with these parameters. */
function stopsAt(spec: FactorySpec, id: string, value: (key: string) => Param): number {
  const stage = spec.blueprint.stages[id]
  if (!stage) return 0
  if (spec.id !== STANDARD_FACTORY_ID)
    return Object.values(stage.gates).filter((gate) => waitsForPerson(gate, value)).length
  if (value("finalApproval") === "skip") return 0
  return id === "verify" || (id === "plan" && value("planApproval") !== "skip") ? 1 : 0
}

/** The factory's stages in order, and how often each stops for the person. */
export function factoryPath(spec: FactorySpec, params: Params = {}) {
  const value = (key: string) => ownValue(params, key) ?? spec.parameters[key]?.default
  return spec.blueprint.stageOrder.flatMap((id) => {
    const stage = spec.blueprint.stages[id]
    return stage ? [{ stage, stops: stopsAt(spec, id, value) }] : []
  })
}

/** What the person approves on the way with these parameters, in words. */
export function approvalSentence(spec: FactorySpec, params: Params = {}) {
  const stops = factoryPath(spec, params).flatMap(({ stage, stops: times }) =>
    Array.from({ length: times }, () => stage.displayName),
  )
  if (stops.length === 0) return "Runs without stopping for your approval."
  const last = stops.at(-1)
  const names = stops.length === 1 ? last : `${stops.slice(0, -1).join(", ")} and ${last}`
  return `You approve at ${names}.`
}
