// The right-hand Config panel of the Studio. Runs and Refine live once, in the page header (P1-23);
// here they appear only in context: recent runs of the selected stage and "Refine this stage…".
// Hosts Preview stage, building blocks and custom components (with challenge-backed consent),
// memory policy, roles on this computer, and Copy/Eject, which open a confirmation first.
import { BlocksIcon } from "lucide-react"
import type { ReactElement, ReactNode } from "react"
import { useState } from "react"
import type {
  ComponentBrowserApi,
  ComponentDescriptor,
  ComponentGrant,
  ComponentScope,
  FactoryRunRow,
  FactorySpec,
  FactoryStageDef,
  FactoryTeammateReadiness,
  MemoryStagePolicy,
} from "../../factory-contracts.ts"
import { Button } from "../components/ui/button.tsx"
import { FactoryConfig } from "./inspector/FactoryConfig.tsx"
import { InspectorSection } from "./inspector/InspectorSection.tsx"
import { StageConfig } from "./inspector/StageConfig.tsx"
import { useComponentConsent } from "./inspector/use-component-consent.ts"

export type FactoryInspectorProps = {
  scope: ComponentScope
  spec: FactorySpec
  readiness: FactoryTeammateReadiness
  runs: readonly FactoryRunRow[]
  components: readonly ComponentDescriptor[]
  grants: readonly ComponentGrant[]
  grantsEpoch: number
  componentsApi: ComponentBrowserApi
  selectedStageId: string | null
  onSelectStage: (stageId: string | null) => void
  onPreviewStage: (stage: FactoryStageDef) => void
  /** Opens Runs, filtered to a stage when one is given. */
  onOpenAllRuns: (stageId?: string) => void
  onOpenDefinitionFile: (relPath: string) => void
  onNewComponent: () => void
  /** Opens the agent beside the drawing, on the selected stage. */
  onAsk: () => void
  /** Standard's Config (personal or repository defaults) replaces the generic parameters. */
  standardConfig?: ReactNode
  /** What a preview factory has not proven yet, in one sentence. */
  preview?: string
  /** An agent's draft is drawn: its values are changed by asking, not here. */
  locked?: boolean
  onParamChange: (id: string, value: string | boolean | number) => void
  paramValues: Readonly<Record<string, string | boolean | number>>
  onMemoryPolicyChange?: (stageId: string, policy: MemoryStagePolicy) => void
  hasUnsavedDraft?: boolean
  onSaveDraft?: () => Promise<void>
  onEjectOrCopy: (mode: "copy" | "eject") => Promise<void>
  onGrantsUpdated: (nextEpoch: number, grant?: ComponentGrant) => void
}

/** The save's state stands with the inspector: this row leaves with the draft, before the save ends. */
function UnsavedDraft({
  saving,
  onSaving,
  onSave,
}: {
  saving: boolean
  onSaving: (saving: boolean) => void
  onSave: () => Promise<void>
}) {
  return (
    <div className="fac-consent-row" style={{ margin: "10px 12px 0" }}>
      <span>Unsaved changes</span>
      <Button
        size="xs"
        variant="default"
        style={{ marginLeft: "auto" }}
        disabled={saving}
        onClick={async () => {
          onSaving(true)
          try {
            await onSave()
          } finally {
            onSaving(false)
          }
        }}
      >
        {saving ? "Saving…" : "Save"}
      </Button>
    </div>
  )
}

export function FactoryInspector(props: FactoryInspectorProps): ReactElement {
  const { spec, selectedStageId, standardConfig, hasUnsavedDraft, onSaveDraft } = props
  const [savingDraft, setSavingDraft] = useState(false)
  const [memoryDetails, setMemoryDetails] = useState(false)
  const consent = useComponentConsent(props)
  const stage = selectedStageId ? (spec.blueprint.stages[selectedStageId] ?? null) : null
  const stageConfig = stage ? (
    <StageConfig
      {...props}
      stage={stage}
      consent={consent}
      memoryDetails={memoryDetails}
      onToggleMemoryDetails={() => setMemoryDetails((prev) => !prev)}
    />
  ) : null

  return (
    <aside className="fac-insp" aria-label="Factory inspector" data-testid="factory-inspector">
      <div className="fac-insp-body">
        {hasUnsavedDraft && onSaveDraft ? (
          <UnsavedDraft saving={savingDraft} onSaving={setSavingDraft} onSave={onSaveDraft} />
        ) : null}
        {standardConfig ? (
          <>
            {standardConfig}
            {stage ? (
              <InspectorSection Icon={BlocksIcon} title={`${stage.displayName} details`}>
                {stageConfig}
              </InspectorSection>
            ) : null}
          </>
        ) : (
          (stageConfig ?? <FactoryConfig {...props} />)
        )}
      </div>
    </aside>
  )
}
