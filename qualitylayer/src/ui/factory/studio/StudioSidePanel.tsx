// The panel beside the drawing: the factory's Config, or the agent that changes it.
import { CheckIcon } from "lucide-react"
import { type ComponentGrant, STANDARD_FACTORY_ID } from "../../../factory-contracts.ts"
import { Resizer } from "../../Resizer.tsx"
import { type AskSettings, FactoryAgentPanel } from "../FactoryAgentPanel.tsx"
import { FactoryInspector } from "../FactoryInspector.tsx"
import { FactorySide } from "../FactorySide.tsx"
import { FactoryStandardConfig } from "../FactoryStandardConfig.tsx"
import { clearDraft, getDraft } from "../factory-drafts.ts"
import type { StudioProps } from "./studio-props.ts"
import type { LoadedFactory } from "./studio-state.ts"
import { yamlDraftKey } from "./use-factory-yaml.ts"
import type { Studio } from "./use-studio.ts"

type PanelProps = { props: StudioProps; studio: Studio; loaded: LoadedFactory }

const NO_AGENTS: AskSettings = { config: null, installed: null }

/** How Config saves: Standard's at once, a built-in one's not at all. */
function ConfigStatus({ props, studio, loaded }: PanelProps) {
  if (studio.isStandard && props.defaultsApi)
    return (
      <span className="fac-saved">
        <CheckIcon size={12} aria-hidden="true" />
        Saves as you change
      </span>
    )
  return loaded.spec.builtIn ? <span className="fac-saved">Read-only</span> : null
}

/** Standard's Config: the person's defaults, or those of the repository in view. */
function StandardConfig({ props, studio, loaded }: PanelProps) {
  const { project, checkoutId, detail, view, askAgent, openCopy } = studio
  return (
    <FactoryStandardConfig
      spec={loaded.spec}
      readiness={loaded.readiness}
      project={
        project
          ? {
              id: project.id,
              name: project.name,
              ...(checkoutId ? { checkoutId } : {}),
              usesStandard: props.defaultFor(project.id) === STANDARD_FACTORY_ID,
            }
          : null
      }
      api={props.defaultsApi}
      stageFilter={view.selectedStageId ?? ""}
      onStageFilter={(stageId) => view.setSelectedStageId(stageId || null)}
      onSpecChange={detail.setSpec}
      onRefineWithAgent={askAgent}
      onCopyToRepository={() => openCopy("copy")}
    />
  )
}

function AgentPanel({ props, studio, loaded: { spec, shownSpec } }: PanelProps) {
  const { draftApi = null, agents = NO_AGENTS } = props
  const { activeRef, session, view, yaml } = studio
  const { selectedStageId } = view

  /** The person's own unsaved YAML becomes the start of the agent's draft. */
  async function beginDraft() {
    const key = yamlDraftKey(activeRef)
    const own = getDraft(key)
    if (!own || !draftApi) return
    await draftApi.begin(activeRef, own.content, own.baseDigest ?? yaml.digest)
    clearDraft(key)
  }

  return (
    <FactoryAgentPanel
      factoryRef={activeRef}
      factoryName={spec.name}
      relDir={spec.relDir ?? ""}
      run={session.run}
      stage={selectedStageId ? (shownSpec.blueprint.stages[selectedStageId] ?? null) : null}
      onClearStage={() => view.setSelectedStageId(null)}
      settings={agents}
      onBegin={beginDraft}
    />
  )
}

function ConfigPanel({ props, studio, loaded }: PanelProps) {
  const { api, scope, activeFactoryId, changes, detail, runs, view, edits, config } = studio
  const { spec, shownSpec, readiness } = loaded
  const preview = studio.factories.find((entry) => entry.id === activeFactoryId)?.preview

  function takeGrant(nextEpoch: number, grant?: ComponentGrant) {
    detail.setGrantsEpoch(nextEpoch)
    if (!grant) return
    detail.setGrants((prev) => [...prev, grant])
    detail.setComponents((prev) =>
      prev.map((c) =>
        c.ref === grant.id && c.digest === grant.digest ? { ...c, trust: "allowed" } : c,
      ),
    )
  }

  return (
    <FactoryInspector
      scope={scope}
      spec={shownSpec}
      locked={changes !== null}
      readiness={readiness}
      runs={runs}
      components={detail.components}
      grants={detail.grants}
      grantsEpoch={detail.grantsEpoch}
      componentsApi={api.components}
      selectedStageId={view.selectedStageId}
      onSelectStage={view.setSelectedStageId}
      onPreviewStage={view.setPreviewStage}
      onOpenAllRuns={(stageId) => {
        view.setRunsStageId(stageId ?? null)
        view.setTab("runs")
      }}
      onOpenDefinitionFile={studio.openDefinitionFile}
      onNewComponent={() => view.setAuthorOpen(true)}
      onAsk={studio.askAgent}
      onParamChange={(id, value) => void config.changeParam(id, value)}
      paramValues={detail.paramValues}
      {...(changes
        ? {}
        : { onMemoryPolicyChange: (id, policy) => void config.changeMemory(id, policy) })}
      hasUnsavedDraft={edits.dirty && !spec.builtIn && view.mode === "visual"}
      onSaveDraft={config.saveDraft}
      onEjectOrCopy={async (mode) => studio.openCopy(mode)}
      standardConfig={
        studio.isStandard ? <StandardConfig props={props} studio={studio} loaded={loaded} /> : null
      }
      {...(preview ? { preview } : {})}
      onGrantsUpdated={takeGrant}
    />
  )
}

export function StudioSidePanel({ tab, ...panel }: PanelProps & { tab: "config" | "agent" }) {
  const { props, studio, loaded } = panel
  const width = studio.view.panelWidth
  return (
    <div className="fac-insp-wrap">
      <Resizer
        side="left"
        width={width.width}
        min={width.min}
        max={width.max}
        label="Config width"
        onResize={width.setWidth}
        onReset={width.reset}
      />
      <FactorySide
        tab={tab}
        {...(props.draftApi && !loaded.spec.builtIn ? { onTab: studio.showPanel } : {})}
        status={<ConfigStatus {...panel} />}
        agent={<AgentPanel {...panel} />}
      >
        <ConfigPanel {...panel} />
      </FactorySide>
    </div>
  )
}
