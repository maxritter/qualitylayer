import { ComponentIcon, FrameIcon, SearchIcon } from "lucide-react"
import type { ProjectComponentUse } from "../../core/design/project-components.ts"
import type { ComponentPropDef, DesignComponent, DesignModel } from "../../core/design/schema.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { ProjectComponentPreview } from "./DesignRenderer.tsx"

export function KitComponentList({
  components,
  selectedId,
  search,
  setSearch,
  change,
}: {
  components: DesignComponent[]
  selectedId?: string
  search: string
  setSearch: (value: string) => void
  change: (id: string) => void
}) {
  return (
    <aside className="ql-component-kit-list" aria-label="Project components">
      <label className="ql-component-search">
        <SearchIcon size={16} aria-hidden="true" />
        <input
          type="search"
          aria-label="Search components"
          placeholder="Search components"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      {components.map((component) => (
        <button
          type="button"
          className="ql-component-record-link"
          key={component.id}
          aria-pressed={component.id === selectedId}
          onClick={() => change(component.id)}
        >
          <ComponentIcon aria-hidden="true" />
          {component.name}
        </button>
      ))}
      {!components.length && <p>No matching components.</p>}
    </aside>
  )
}

const hasChoice = (items: string[] | undefined) => (items?.length ?? 0) > 1

function KitOptionSelect({
  label,
  value,
  items,
  change,
}: {
  label: string
  value: string
  items: string[] | undefined
  change: (value: string) => void
}) {
  if (!items || !hasChoice(items)) return null
  return (
    <label>
      {label}{" "}
      <select value={value} onChange={(event) => change(event.target.value)}>
        {items.map((item) => (
          <option key={item}>{item}</option>
        ))}
      </select>
    </label>
  )
}

export function KitPreviewCard({
  selected,
  dependencies,
  model,
  variant,
  state,
  overrides,
  onVariant,
  onState,
}: {
  selected: DesignComponent
  dependencies: DesignComponent[]
  model: DesignModel
  variant: string
  state: string
  overrides: Record<string, unknown>
  onVariant: (value: string) => void
  onState: (value: string) => void
}) {
  return (
    <section>
      <h4>{selected.name}</h4>
      {(hasChoice(selected.variants) || hasChoice(selected.states)) && (
        <div className="ql-component-kit-options">
          <KitOptionSelect
            label="Variant"
            value={variant}
            items={selected.variants}
            change={onVariant}
          />
          <KitOptionSelect label="State" value={state} items={selected.states} change={onState} />
        </div>
      )}
      <ProjectComponentPreview
        model={model}
        componentId={selected.id}
        variant={variant}
        state={state}
        props={overrides}
      />
      <Disclosure className="ql-component-kit-source" head="Source reference">
        <code>{selected.id}</code>
      </Disclosure>
      {selected.slots?.length ? <p>Slots · {selected.slots.join(", ")}</p> : null}
      {dependencies.length ? <p>Uses {dependencies.map(({ name }) => name).join(", ")}</p> : null}
    </section>
  )
}

function KitPropControl({
  name,
  def,
  value,
  change,
}: {
  name: string
  def: ComponentPropDef
  value: unknown
  change: (value: unknown) => void
}) {
  const current = value ?? def.default
  if (def.values?.length)
    return (
      <select
        aria-label={name}
        value={String(current ?? "")}
        onChange={(event) => change(event.target.value)}
      >
        {def.values.map((item) => (
          <option key={item}>{item}</option>
        ))}
      </select>
    )
  if (def.type === "boolean")
    return (
      <input
        aria-label={name}
        type="checkbox"
        checked={Boolean(current)}
        onChange={(event) => change(event.target.checked)}
      />
    )
  if (def.type === "string" || def.type === "number") {
    const numeric = def.type === "number"
    return (
      <input
        aria-label={name}
        type={numeric ? "number" : "text"}
        value={String(current ?? "")}
        onChange={(event) => change(numeric ? event.target.valueAsNumber : event.target.value)}
      />
    )
  }
  return <code>{JSON.stringify(current) ?? def.type}</code>
}

export function KitProperties({
  props,
  overrides,
  change,
}: {
  props: DesignComponent["props"]
  overrides: Record<string, unknown>
  change: (overrides: Record<string, unknown>) => void
}) {
  return (
    <section>
      <h4>Properties</h4>
      <div className="ql-component-kit-options">
        {Object.entries(props).map(([name, def]) => (
          <div className="ql-component-kit-prop" key={name}>
            {name}
            <KitPropControl
              name={name}
              def={def}
              value={overrides[name]}
              change={(value) => change({ ...overrides, [name]: value })}
            />
          </div>
        ))}
      </div>
      {!!Object.keys(overrides).length && (
        <button type="button" className="q-btn sm" onClick={() => change({})}>
          Reset overrides
        </button>
      )}
    </section>
  )
}

function originLabel(use: ProjectComponentUse) {
  if (use.origin === "direct") return ""
  if (use.origin !== "master") return "Nested"
  return use.nested ? "Nested in master" : "In master"
}

/** What tells one use of a screen from the next: its state, how it got there, and its position. */
function labelsOfUse(model: DesignModel, use: ProjectComponentUse, uses: ProjectComponentUse[]) {
  const same = uses.filter((u) => u.screenId === use.screenId && u.variantId === use.variantId)
  const state = model.screens[use.screenId]?.variants?.find((v) => v.id === use.variantId)?.name
  const position = same.length > 1 ? `${same.indexOf(use) + 1} of ${same.length}` : ""
  return [state, originLabel(use), position].filter(Boolean)
}

export function KitUses({
  model,
  uses,
  onOpen,
}: {
  model: DesignModel
  uses: ProjectComponentUse[]
  onOpen: (screen: string, variant?: string, instance?: readonly string[]) => void
}) {
  return (
    <section>
      <h4>Where it’s used</h4>
      {uses.length ? (
        uses.map((use) => (
          <button
            type="button"
            className="ql-component-record-link"
            key={JSON.stringify([use.screenId, use.variantId, use.instancePath])}
            onClick={() => onOpen(use.screenId, use.variantId, use.instancePath)}
          >
            <FrameIcon aria-hidden="true" />
            {model.screens[use.screenId]?.name}{" "}
            <small>
              {labelsOfUse(model, use, uses).map((label) => (
                <span key={label}>{label}</span>
              ))}
            </small>
          </button>
        ))
      ) : (
        <p>No instances on screens.</p>
      )}
    </section>
  )
}
