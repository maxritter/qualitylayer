import { useMemo, useState } from "react"
import { inspectProjectComponent } from "../../core/design/project-components.ts"
import type { DesignModel } from "../../core/design/schema.ts"
import {
  KitComponentList,
  KitPreviewCard,
  KitProperties,
  KitUses,
} from "./ComponentInspectorParts.tsx"
import "./component-inspector.css"

export function ComponentInspector({
  model,
  onOpenScreen,
}: {
  model: DesignModel
  onOpenScreen: (screen: string, variant?: string, instance?: readonly string[]) => void
}) {
  const [search, setSearch] = useState("")
  const all = useMemo(
    () => Object.values(model.components).sort((a, b) => a.name.localeCompare(b.name)),
    [model.components],
  )
  const query = search.trim().toLowerCase()
  const components = all.filter(({ id, name, shadcn }) =>
    [id, name, shadcn].some((value) => value.toLowerCase().includes(query)),
  )
  const [selectedId, select] = useState("")
  const selected = all.find((item) => item.id === selectedId) ?? components[0]
  const inspected = useMemo(
    () => (selected ? inspectProjectComponent(model, selected.id) : undefined),
    [model, selected],
  )
  const [variant, setVariant] = useState("default")
  const [state, setState] = useState("default")
  const [overrides, setOverrides] = useState<Record<string, unknown>>({})
  function changeComponent(id: string) {
    select(id)
    setVariant("default")
    setState("default")
    setOverrides({})
  }
  if (!all.length)
    return <div className="ql-des-card">No components in this Design Artifact yet.</div>

  return (
    <div className="ql-component-kit" data-testid="design-component-inspector">
      <KitComponentList
        components={components}
        selectedId={selected?.id}
        search={search}
        setSearch={setSearch}
        change={changeComponent}
      />
      {selected && inspected ? (
        <div className="ql-component-kit-detail">
          <KitPreviewCard
            selected={selected}
            dependencies={inspected.dependencies}
            model={model}
            variant={variant}
            state={state}
            overrides={overrides}
            onVariant={setVariant}
            onState={setState}
          />
          <KitProperties props={selected.props} overrides={overrides} change={setOverrides} />
          <KitUses model={model} uses={inspected.uses} onOpen={onOpenScreen} />
        </div>
      ) : null}
    </div>
  )
}
