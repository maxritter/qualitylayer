// The panel beside the drawing: the factory's settings, or the agent that changes it.
import { SlidersHorizontalIcon } from "lucide-react"
import { type ComponentGrant, STANDARD_FACTORY_ID } from "../../../factory-contracts.ts"
import { agentName } from "../../agent-window/dock-helpers.ts"
import { useTerminalLayout } from "../../agent-window/layout.tsx"
import { AgentMark } from "../../kit/marks/index.ts"
import { Resizer } from "../../Resizer.tsx"
import type { RunWindow } from "../../run-context.tsx"
import { FactoryAgentPanel } from "../FactoryAgentPanel.tsx"
import { type AskSettings, FactoryAsk } from "../FactoryAsk.tsx"
import { clearDraft, getDraft } from "../factory-drafts.ts"
import { roleName } from "../factory-words.ts"
import { FactoryPanel } from "../panel/FactoryPanel.tsx"
import type { PanelModel } from "../panel/panel-model.ts"
import { fixedValues } from "../panel/panel-values.ts"
import { useOwnFile } from "../panel/use-own-file.ts"
import { useStandardValues } from "../panel/use-standard-values.ts"
import { mistake } from "./last-valid.ts"
import { StudioDraft } from "./StudioDraft.tsx"
import type { StudioProps } from "./studio-props.ts"
import type { LoadedFactory } from "./studio-state.ts"
import { yamlDraftKey } from "./use-factory-yaml.ts"
import type { Studio } from "./use-studio.ts"

type PanelProps = { props: StudioProps; studio: Studio; loaded: LoadedFactory }

const NO_AGENTS: AskSettings = { config: null, installed: null }

const agentHolds = ({ session, changes }: Studio): boolean => session.live || changes !== null

const openStage = ({ view }: Studio, { shownSpec }: LoadedFactory) =>
  view.selectedStageId ? (shownSpec.blueprint.stages[view.selectedStageId] ?? null) : null

function brokenOf({ view }: Studio, { spec }: LoadedFactory): PanelModel["broken"] {
  const found = spec.builtIn ? null : mistake(spec)
  return found && { ...found, open: () => view.setMode("yaml") }
}

/** What every kind of factory shows and can open. */
function sharedModel({ props, studio, loaded }: PanelProps) {
  const { api, scope, activeRef, detail, view } = studio
  const preview = studio.factories.find(({ id }) => id === studio.activeFactoryId)?.preview
  const { onConfig } = props

  function takeGrant(nextEpoch: number, grant?: ComponentGrant) {
    detail.setGrantsEpoch(nextEpoch)
    if (!grant) return
    detail.setGrants((prev) => [...prev, grant])
    detail.setComponents((prev) =>
      prev.map((each) =>
        each.ref === grant.id && each.digest === grant.digest
          ? { ...each, trust: "allowed" }
          : each,
      ),
    )
  }

  return {
    spec: loaded.shownSpec,
    readiness: loaded.readiness,
    ...(preview ? { preview } : {}),
    runs: studio.runs,
    broken: brokenOf(studio, loaded),
    agentHolds: agentHolds(studio),
    settings: props.agents ?? NO_AGENTS,
    onSettings: onConfig
      ? async (patch: unknown) => {
          await onConfig(patch)
          await studio.refresh()
        }
      : null,
    components: detail.components,
    consent: {
      componentsApi: api.components,
      scope,
      grantsEpoch: detail.grantsEpoch,
      onGrantsUpdated: takeGrant,
    },
    readText: studio.readText,
    onStage: view.setSelectedStageId,
    onRuns: (stageId?: string) => {
      view.setRunsStageId(stageId ?? null)
      view.setTab("runs")
    },
    onFile: studio.openDefinitionFile,
    onNewBlock: () => view.setAuthorOpen(true),
    onCopy: () => studio.openCopy("copy"),
    onUnignore: async () => {
      const { gitignoreDigest } = loaded.readiness.gitVisibility
      // Also after a refusal: the next try starts from the .gitignore that is there now.
      try {
        await api.applyGitignorePatch(activeRef, gitignoreDigest ?? null)
      } finally {
        await studio.refresh()
      }
    },
  } satisfies Omit<PanelModel, "kind" | "values">
}

/** The first request: beside the settings, until an agent works here or its draft waits. */
function Ask({ props, studio, loaded }: PanelProps) {
  const { activeRef, activeFactoryId, side, showPanel, yaml } = studio
  const { draftApi = null, agents = NO_AGENTS } = props
  const { builtIn, relDir } = loaded.spec
  if (agentHolds(studio) || (!builtIn && !draftApi)) return null

  /** The person's own unsaved YAML becomes the start of the agent's draft. */
  async function beginDraft() {
    const key = yamlDraftKey(activeRef)
    const own = getDraft(key)
    if (!own || !draftApi) return
    await draftApi.begin(activeRef, own.content, own.baseDigest ?? yaml.digest)
    clearDraft(key, own.content)
  }

  return (
    <FactoryAsk
      key={activeFactoryId}
      factoryRef={activeRef}
      relDir={relDir ?? ""}
      stage={openStage(studio, loaded)}
      settings={agents}
      broken={brokenOf(studio, loaded)}
      open={side === "ask"}
      onOpen={(open) => showPanel(open ? "ask" : "settings")}
      onStarted={() => showPanel("agent")}
      onStarting={studio.setAgentStarts}
      onBegin={beginDraft}
      {...(builtIn
        ? { onCopy: (seed: string) => props.onAskAbout(activeFactoryId, { seed }) }
        : {})}
    />
  )
}

function Shown({ model, ...panel }: PanelProps & { model: PanelModel }) {
  const { studio, loaded } = panel
  const { run } = studio.session
  return (
    <FactoryPanel
      model={model}
      stage={openStage(studio, loaded)}
      toAgent={
        run ? (
          <button
            type="button"
            className="fac-pan-pick fac-pan-to-agent"
            title="Back to the conversation"
            onClick={() => studio.showPanel("agent")}
          >
            <AgentMark agent={run.agent} size={14} />
            <span>{agentName(run)}</span>
          </button>
        ) : null
      }
      draft={studio.changes ? <StudioDraft studio={studio} /> : null}
      ask={<Ask {...panel} />}
    />
  )
}

/** Standard: the person's own values, or those of the chosen repository. */
function StandardPanel(panel: PanelProps) {
  const { props, studio, loaded } = panel
  const { project, checkoutId } = studio
  const values = useStandardValues({
    initialSpec: loaded.savedSpec,
    repository: project ? { id: project.id, ...(checkoutId ? { checkoutId } : {}) } : null,
    api: props.defaultsApi,
    onSpecChange: studio.detail.setSpec,
  })
  const model: PanelModel = {
    ...sharedModel(panel),
    kind: "standard",
    values,
    scope: {
      repositories: props.projects,
      chosen: project?.id ?? "",
      uses: (id) => {
        const factory = props.defaultFor(id)
        return { standard: factory === STANDARD_FACTORY_ID, name: roleName(factory) }
      },
      onChoose: (id) =>
        props.navigate({ factoryId: STANDARD_FACTORY_ID, ...(id ? { project: id } : {}) }),
    },
  }
  return <Shown {...panel} model={model} />
}

const BuiltInPanel = (panel: PanelProps) => (
  <Shown
    {...panel}
    model={{ ...sharedModel(panel), kind: "builtin", values: fixedValues(panel.loaded.shownSpec) }}
  />
)

function OwnPanel(panel: PanelProps) {
  const { studio, loaded } = panel
  const { source, detail, edits, project } = studio
  const shared = sharedModel(panel)
  const { values, own } = useOwnFile({
    source,
    detail,
    edits,
    saved: loaded.savedSpec,
    edited: loaded.shownSpec,
    repository: project?.name ?? "this repository",
    inYaml: studio.view.mode === "yaml",
    rests: shared.broken !== null || shared.agentHolds || studio.agentStarts,
  })
  return <Shown {...panel} model={{ ...shared, kind: "own", values, own }} />
}

/** The agent's session, with the way back to the settings. */
function AgentSide({ run, props, studio, loaded }: PanelProps & { run: RunWindow }) {
  const layout = useTerminalLayout()
  return (
    <div className="fac-side" data-testid="factory-side">
      <div className="fac-side-top">
        <fieldset className="fac-side-tabs" aria-label="Beside the drawing">
          <button type="button" aria-pressed={false} onClick={() => studio.showPanel("settings")}>
            <SlidersHorizontalIcon size={14} aria-hidden="true" />
            Settings
          </button>
          <button type="button" aria-pressed={true}>
            <AgentMark agent={run.agent} size={14} />
            {agentName(run)}
          </button>
        </fieldset>
        <span className="fac-side-controls" ref={layout?.controls} />
      </div>
      <div className="fac-side-agent" ref={layout?.sidebarBody} />
      <FactoryAgentPanel
        factoryRef={studio.activeRef}
        run={run}
        stage={openStage(studio, loaded)}
        onClearStage={() => studio.view.setSelectedStageId(null)}
        settings={props.agents ?? NO_AGENTS}
      />
    </div>
  )
}

function Side(panel: PanelProps) {
  const { studio, loaded } = panel
  const { run } = studio.session
  if (studio.side === "agent" && run) return <AgentSide {...panel} run={run} />
  if (studio.isStandard) return <StandardPanel {...panel} />
  return loaded.spec.builtIn ? <BuiltInPanel {...panel} /> : <OwnPanel {...panel} />
}

export function StudioSidePanel(panel: PanelProps) {
  const { panelWidth } = panel.studio.view
  return (
    <div className="fac-side-wrap">
      <Resizer
        side="left"
        width={panelWidth.width}
        min={panelWidth.min}
        max={panelWidth.max}
        label="Panel width"
        onResize={panelWidth.setWidth}
        onReset={panelWidth.reset}
      />
      <Side {...panel} />
    </div>
  )
}
