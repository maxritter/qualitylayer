import { useMemo, useState } from "react"
import { inspectProjectComponent } from "../../core/design/project-components.ts"
import type { DesignModel } from "../../core/design/schema.ts"
import type { ProductDesignClient } from "../api-product.ts"
import { KitAddToDesign, useKitDraft } from "./ProductComponentKitAdd.tsx"
import {
  KitComponentList,
  KitPreviewCard,
  KitProperties,
  KitUses,
} from "./ProductComponentKitParts.tsx"
import { matchesProductSearch } from "./ProductLibraryParts.tsx"
import "./product-kit.css"

export function ProductComponentKit({
  model,
  project,
  artifact,
  client,
  onOpen,
  onSource,
  onLibrary,
  onSavedModel,
  readOnly = false,
}: {
  model: DesignModel
  project: string
  artifact?: string
  client: ProductDesignClient
  onOpen: (screen: string, variant?: string, instance?: readonly string[]) => void
  onSource?: () => void
  onLibrary: () => void
  onSavedModel?: (model: DesignModel) => void
  readOnly?: boolean
}) {
  const [search, setSearch] = useState("")
  const all = useMemo(
    () => Object.values(model.components).sort((a, b) => a.name.localeCompare(b.name)),
    [model.components],
  )
  const components = all.filter((definition) =>
    matchesProductSearch(search, definition.id, definition.name, definition.shadcn),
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
  const kit = useKitDraft({ model, project, artifact, client, onSavedModel })
  const appliedModel =
    kit.radius === undefined ? model : { ...model, tokens: { ...model.tokens, radius: kit.radius } }
  function changeComponent(id: string) {
    select(id)
    setVariant("default")
    setState("default")
    setOverrides({})
    kit.setDraft(undefined)
  }
  function changed<T>(set: (value: T) => void) {
    return (value: T) => {
      set(value)
      kit.setDraft(undefined)
    }
  }
  return (
    <div className="ql-prod-kit">
      <KitComponentList
        components={components}
        selectedId={selected?.id}
        search={search}
        setSearch={setSearch}
        change={changeComponent}
      />
      {selected && inspected ? (
        <div className="ql-prod-kit-detail">
          <KitPreviewCard
            selected={selected}
            dependencies={inspected.dependencies}
            model={appliedModel}
            variant={variant}
            state={state}
            overrides={overrides}
            onSource={onSource}
            onVariant={changed(setVariant)}
            onState={changed(setState)}
          />
          <KitProperties
            props={selected.props}
            overrides={overrides}
            change={changed(setOverrides)}
          />
          <KitUses model={model} uses={inspected.uses} onOpen={onOpen} />
          {!readOnly && inspected.status === "supported" && (
            <KitAddToDesign
              kit={kit}
              onLibrary={onLibrary}
              prepare={() =>
                kit.prepare({
                  selected,
                  dependencies: inspected.dependencies,
                  variant,
                  state,
                  props: overrides,
                })
              }
            />
          )}
        </div>
      ) : null}
    </div>
  )
}
