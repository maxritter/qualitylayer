// The panel beside the drawing, for the whole factory or one stage of it: one title, where a change
// goes, the settings, what is not finished yet, and one place to ask an agent.
import { ArrowLeftIcon, CheckIcon, ChevronDownIcon, LayoutListIcon } from "lucide-react"
import { type ReactNode, useEffect, useMemo, useState } from "react"
import type { FactoryStageDef } from "../../../factory-contracts.ts"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx"
import { foldShortForm, holderOf } from "../blueprint/fold.ts"
import "./factory-panel.css"
import { PanelEnd } from "./PanelEnd.tsx"
import { PanelStage } from "./PanelStage.tsx"
import { PanelWhere } from "./PanelWhere.tsx"
import { PanelWhole, StageIcon } from "./PanelWhole.tsx"
import type { PanelModel } from "./panel-model.ts"
import { changedRows, stagesOf } from "./panel-rows.ts"

function changedIn({ spec, values, own }: PanelModel, { id }: FactoryStageDef): boolean {
  if (changedRows(spec, id, values.changed).length > 0) return true
  if (!own) return false
  return own.pageRemoved(id) || own.memoryBefore(id) !== undefined
}

const Tick = ({ on, changed }: { on: boolean; changed: boolean }) => (
  <span className="fac-pan-tick">
    {changed ? <i role="img" aria-label="Has your changes" title="Has your changes" /> : null}
    {on ? <CheckIcon aria-label="Shown now" /> : null}
  </span>
)

function StageMenu({ model, stage }: { model: PanelModel; stage: FactoryStageDef | null }) {
  const { spec, onStage } = model
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="fac-pan-title"
        title="Show another stage"
        data-testid="factory-stage-picker"
      >
        {stage ? <StageIcon stage={stage} /> : <LayoutListIcon size={15} aria-hidden="true" />}
        <h3>{stage?.displayName ?? "Whole factory"}</h3>
        <ChevronDownIcon size={14} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="fac-pan-stages" aria-label="Stages">
        <DropdownMenuItem onClick={() => onStage(null)}>
          <LayoutListIcon aria-hidden="true" />
          Whole factory
          <Tick on={stage === null} changed={false} />
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {stagesOf(spec).map((each) => (
          <DropdownMenuItem key={each.id} onClick={() => onStage(each.id)}>
            <StageIcon stage={each} size={12} />
            {each.displayName}
            <Tick on={each.id === stage?.id} changed={changedIn(model, each)} />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const SHOWN_MS = 2600

/** "Saved" for a moment after each save. */
function useSavedWord(saves: number): boolean {
  const [seen, setSeen] = useState(saves)
  useEffect(() => {
    if (saves === seen) return
    const timer = setTimeout(() => setSeen(saves), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [saves, seen])
  return saves !== seen
}

export function FactoryPanel({
  model: written,
  stage: shown,
  toAgent,
  draft,
  ask,
}: {
  model: PanelModel
  stage: FactoryStageDef | null
  /** The way to the agent's session, while there is one. */
  toAgent: ReactNode
  draft: ReactNode
  ask: ReactNode
}) {
  const [roles, setRoles] = useState(0)
  // As the drawing: a short form's checks and review are the stage's own.
  const spec = useMemo(() => foldShortForm(written.spec), [written.spec])
  const model = { ...written, spec }
  const stage = shown ? (spec.blueprint.stages[holderOf(written.spec, shown.id)] ?? shown) : null
  const { values, own } = model
  const waits = own !== undefined && (own.unsaved > 0 || own.typed)
  const stored = !values.saving && values.refused.length === 0 && !waits
  const saved = useSavedWord(values.saved + roles) && stored
  const onSaved = () => setRoles((count) => count + 1)
  return (
    <aside className="fac-pan" aria-label="Factory settings" data-testid="factory-panel">
      <header className="fac-pan-head">
        {stage ? (
          <button
            type="button"
            className="q-btn sm quiet icon"
            aria-label="Back to the whole factory"
            title="Back to the whole factory"
            onClick={() => model.onStage(null)}
          >
            <ArrowLeftIcon size={15} aria-hidden="true" />
          </button>
        ) : null}
        <StageMenu model={model} stage={stage} />
        {toAgent}
      </header>
      <PanelWhere model={model} saved={saved} />
      <div className="fac-pan-body" key={stage?.id ?? ""}>
        {stage ? (
          <PanelStage model={model} stage={stage} onSaved={onSaved} />
        ) : (
          <PanelWhole model={model} onSaved={onSaved} />
        )}
      </div>
      <PanelEnd model={model} stage={stage} draft={draft} />
      {ask}
    </aside>
  )
}
