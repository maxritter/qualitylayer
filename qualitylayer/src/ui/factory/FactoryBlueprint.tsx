// Blueprint Visual B canvas + floating [Visual | Split | YAML] mode pill.
// Split replaces Inspector and syncs selected stage node ↔ YAML line spans bidirectionally.
import { Columns2Icon, FileCode2Icon, WorkflowIcon } from "lucide-react"
import type { ReactElement } from "react"
import type { FactorySpec } from "../../factory-contracts.ts"
import { BlueprintGraph } from "./blueprint/BlueprintGraph.tsx"
import { BlueprintYaml } from "./blueprint/BlueprintYaml.tsx"
import {
  useYamlCheck,
  type YamlSaveResult,
  type YamlValidation,
} from "./blueprint/use-yaml-check.ts"
import { type DrawnStage, stagesInOrder } from "./draft-marks.ts"
import type { ShownRun } from "./run-status.ts"

export type BlueprintMode = "visual" | "split" | "yaml"

export type FactoryBlueprintProps = {
  spec: FactorySpec
  /** The stages as an agent's draft leaves them, with what is new, changed or removed. */
  stages?: readonly DrawnStage[]
  runs: readonly ShownRun[]
  mode: BlueprintMode
  onModeChange: (mode: BlueprintMode) => void
  selectedStageId: string | null
  onSelectStage: (stageId: string | null) => void
  highlightedStageId?: string | null
  yamlContent: string
  yamlDigest: string | null
  yamlLoading: boolean
  yamlReadOnly: boolean
  /** The line of the mistake that keeps the definition from being read. */
  yamlMistake?: number
  onYamlChange: (next: string) => void
  onYamlValidate: () => Promise<YamlValidation>
  onYamlSave: () => Promise<YamlSaveResult>
  onYamlReload: () => Promise<void>
  /** The editor holds an unsaved draft of this factory. */
  yamlDirty?: boolean
  onYamlDiscard?: () => void
  onOpenAutomations: () => void
  onOpenDefinitionFile: (relPath: string) => void
}

const MODES = [
  ["visual", "Visual", WorkflowIcon],
  ["split", "Split", Columns2Icon],
  ["yaml", "YAML", FileCode2Icon],
] as const

function ModePill({ mode, onModeChange }: Pick<FactoryBlueprintProps, "mode" | "onModeChange">) {
  return (
    <div className="fac-mode-bar">
      <fieldset className="fac-mode-pill" aria-label="Blueprint view mode">
        {MODES.map(([value, label, Icon]) => (
          <button
            key={value}
            type="button"
            className="fac-mode-btn"
            aria-pressed={mode === value}
            onClick={() => onModeChange(value)}
          >
            <Icon size={13} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </fieldset>
    </div>
  )
}

export function FactoryBlueprint(props: FactoryBlueprintProps): ReactElement {
  const { spec, stages, runs, mode, selectedStageId, onSelectStage, yamlContent } = props
  const check = useYamlCheck(yamlContent, {
    onValidate: props.onYamlValidate,
    onSave: props.onYamlSave,
    onReload: props.onYamlReload,
  })

  const graph = (
    <BlueprintGraph
      spec={spec}
      stages={stages ?? stagesInOrder(spec)}
      runs={runs}
      selectedStageId={selectedStageId}
      highlightedStageId={props.highlightedStageId}
      onSelectStage={onSelectStage}
      onOpenAutomations={props.onOpenAutomations}
    />
  )
  const yaml = (
    <BlueprintYaml
      spec={spec}
      selectedStageId={selectedStageId}
      followsCursor={mode === "split"}
      onSelectStage={onSelectStage}
      content={yamlContent}
      mistakeLine={props.yamlMistake}
      digest={props.yamlDigest}
      loading={props.yamlLoading}
      readOnly={props.yamlReadOnly}
      dirty={props.yamlDirty ?? false}
      onChange={props.onYamlChange}
      onDiscard={props.onYamlDiscard}
      onOpenDefinition={() => props.onOpenDefinitionFile("factory.yaml")}
      check={check}
    />
  )

  return (
    <div className="fac-canvas-wrap" data-mode={mode}>
      <ModePill mode={mode} onModeChange={props.onModeChange} />
      {mode === "visual" ? graph : null}
      {mode === "split" ? (
        <>
          <div className="fac-split-graph">{graph}</div>
          {yaml}
        </>
      ) : null}
      {mode === "yaml" ? yaml : null}
    </div>
  )
}
