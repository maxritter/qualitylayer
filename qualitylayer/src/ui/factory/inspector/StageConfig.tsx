// The inspector of one stage: its page, building blocks, memory and who runs it.
import { BlocksIcon, BotIcon, EyeIcon, FileTextIcon, HistoryIcon, XIcon } from "lucide-react"
import { useContext } from "react"
import type { FactoryRunRow, FactoryStageDef } from "../../../factory-contracts.ts"
import { Button } from "../../components/ui/button.tsx"
import type { FactoryInspectorProps } from "../FactoryInspector.tsx"
import { FactoryPageSections } from "../FactoryPageSections.tsx"
import { RoleAgent } from "../FactoryRoles.tsx"
import { plural, stageTelemetrySummary } from "../factory-helpers.ts"
import { iconByName, surfaceIcon, surfaceTone } from "../factory-icons.ts"
import { FactoryPagesContext } from "../factory-pages.ts"
import { runsWithoutAgent, stageLine, stageRunner } from "../factory-words.ts"
import { BlockGroups } from "./BlockGroups.tsx"
import { InspectorSection } from "./InspectorSection.tsx"
import { StageMemory } from "./StageMemory.tsx"
import { stageBlockGroups } from "./stage-blocks.ts"
import type { ComponentConsent } from "./use-component-consent.ts"

function StageHead({ stage, onClose }: { stage: FactoryStageDef; onClose: () => void }) {
  const Icon = iconByName(stage.icon, surfaceIcon(stage.surface))
  return (
    <div className="fac-insp-head">
      <span className="fac-bp-ic" data-tone={surfaceTone(stage.surface)}>
        <Icon size={15} aria-hidden="true" />
      </span>
      <div className="fac-insp-head-txt">
        <b>{stage.displayName}</b>
        <small>{stageLine(stage) ?? stageRunner(stage)}</small>
      </div>
      <Button
        size="icon-sm"
        variant="ghost"
        style={{ marginLeft: "auto" }}
        aria-label="Back to factory overview"
        onClick={onClose}
      >
        <XIcon size={14} aria-hidden="true" />
      </Button>
    </div>
  )
}

function stageRunCount(runs: readonly FactoryRunRow[], stageId: string): number {
  return runs.filter((r) => r.attempts.some((a) => a.stageId === stageId)).length
}

type StageActionsProps = { stage: FactoryStageDef } & Pick<
  FactoryInspectorProps,
  "runs" | "onPreviewStage" | "onOpenDefinitionFile" | "onOpenAllRuns" | "onAsk"
>

function StageActions({
  stage,
  runs,
  onPreviewStage,
  onOpenDefinitionFile,
  onOpenAllRuns,
  onAsk,
}: StageActionsProps) {
  const { promptFile } = stage
  const telemetry = stageTelemetrySummary(runs, stage.id)
  return (
    <>
      <div className="fac-insp-actions">
        <Button size="sm" variant="outline" onClick={() => onPreviewStage(stage)}>
          <EyeIcon size={13} aria-hidden="true" />
          <span>Stage details</span>
        </Button>
        {promptFile ? (
          <Button size="sm" variant="outline" onClick={() => onOpenDefinitionFile(promptFile)}>
            <FileTextIcon size={13} aria-hidden="true" />
            <span>Prompt</span>
          </Button>
        ) : null}
      </div>
      <div className="fac-insp-ctx">
        <button type="button" className="fac-inline-link" onClick={() => onOpenAllRuns(stage.id)}>
          <HistoryIcon size={12} aria-hidden="true" />
          {plural(stageRunCount(runs, stage.id), "run")}
          {telemetry ? ` · ${telemetry}` : ""}
        </button>
        <button type="button" className="fac-inline-link" onClick={onAsk}>
          <BotIcon size={12} aria-hidden="true" />
          Refine this stage…
        </button>
      </div>
    </>
  )
}

/** The stage's page, where the Studio has pages at all. */
function StagePageSection({ stageId }: { stageId: string }) {
  const pages = useContext(FactoryPagesContext)
  const page = pages?.page(stageId) ?? null
  if (!pages || !page) return null
  return (
    <InspectorSection Icon={FileTextIcon} title="Page" open>
      <FactoryPageSections
        page={page}
        places={pages.places(stageId)}
        onEdit={(place) => pages.onEdit(stageId, place)}
        onRemove={(place) => pages.onRemove(stageId, place)}
      />
    </InspectorSection>
  )
}

function StageBlocks({ stage, spec, components, consent, onNewComponent }: StageConfigProps) {
  const pages = useContext(FactoryPagesContext)
  const groups = stageBlockGroups(spec, stage, pages?.page(stage.id)?.from === "factory")
  return (
    <InspectorSection Icon={BlocksIcon} title="Building blocks" open>
      <div className="fac-insp-section-body">
        <BlockGroups groups={groups} components={components} consent={consent} />
        {groups.length === 0 ? <p className="fac-note">Nothing added to this stage.</p> : null}
        <Button size="xs" variant="outline" onClick={onNewComponent}>
          <BlocksIcon size={12} aria-hidden="true" />
          <span>New building block…</span>
        </Button>
      </div>
    </InspectorSection>
  )
}

export type StageConfigProps = FactoryInspectorProps & {
  stage: FactoryStageDef
  consent: ComponentConsent
  memoryDetails: boolean
  onToggleMemoryDetails: () => void
}

export function StageConfig(props: StageConfigProps) {
  const { stage, spec, readiness, consent } = props
  const binding = readiness.bindings.find(
    (b) => b.stageId === stage.id || b.workerId === stage.worker,
  )
  return (
    <>
      <StageHead stage={stage} onClose={() => props.onSelectStage(null)} />
      <StageActions {...props} />
      {consent.error ? (
        <div style={{ padding: "0 14px 10px" }}>
          <div className="fac-error">{consent.error}</div>
        </div>
      ) : null}
      <StagePageSection stageId={stage.id} />
      <StageBlocks {...props} />
      <StageMemory
        stage={stage}
        locked={spec.builtIn}
        detailsShown={props.memoryDetails}
        onPolicy={props.onMemoryPolicyChange}
        onToggleDetails={props.onToggleMemoryDetails}
      />
      <InspectorSection Icon={BotIcon} title="Who runs it" open>
        <div className="fac-insp-section-body">
          <dl className="fac-kv">
            <dt>Role</dt>
            <dd>{stageRunner(stage)}</dd>
            {runsWithoutAgent(stage) ? null : (
              <>
                <dt>Here</dt>
                <dd>
                  <RoleAgent binding={binding} />
                </dd>
              </>
            )}
          </dl>
        </div>
      </InspectorSection>
    </>
  )
}
