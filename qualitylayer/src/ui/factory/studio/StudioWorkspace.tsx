// The Blueprint tab: the drawing or the draft's text, with Config or the agent beside it.
import { FactoryBlueprint } from "../FactoryBlueprint.tsx"
import { FactoryDiff } from "../FactoryDiff.tsx"
import { StudioSidePanel } from "./StudioSidePanel.tsx"
import { panelKey, type SidePanel, type StudioProps } from "./studio-props.ts"
import type { LoadedFactory } from "./studio-state.ts"
import type { Studio } from "./use-studio.ts"

/** The side the person chose; until then the agent's while it has a session or a draft here. */
function sideOf(panel: SidePanel | null, { projectId, activeFactoryId, session }: Studio) {
  if (panel?.factory === panelKey(projectId, activeFactoryId)) return panel.tab
  return session.run || session.draft ? "agent" : "config"
}

function Drawing({
  studio,
  loaded: { spec, shownSpec },
}: {
  studio: Studio
  loaded: LoadedFactory
}) {
  const { api, activeRef, changes, stages, draftYaml, detail, runs, view, yaml, edits } = studio
  const readingYaml = yaml.loading || (yaml.content === "" && !edits.dirty)
  return (
    <FactoryBlueprint
      spec={shownSpec}
      {...(stages ? { stages } : {})}
      runs={runs}
      mode={view.mode}
      onModeChange={view.setMode}
      selectedStageId={view.selectedStageId}
      onSelectStage={view.setSelectedStageId}
      highlightedStageId={view.highlightedStageId}
      yamlContent={draftYaml ?? yaml.content}
      yamlDigest={yaml.digest}
      yamlLoading={!draftYaml && readingYaml}
      yamlReadOnly={spec.builtIn || changes !== null}
      yamlDirty={edits.dirty && !spec.builtIn}
      onYamlDiscard={edits.discard}
      onYamlChange={edits.type}
      onYamlValidate={() =>
        api.validateDraft({
          ref: activeRef,
          baseTreeDigest: detail.treeDigest,
          files: [{ relPath: "factory.yaml", expectedDigest: yaml.digest, content: yaml.content }],
        })
      }
      onYamlSave={edits.commit}
      onYamlReload={async () => {
        await Promise.all([yaml.load(true), studio.refresh()])
      }}
      onOpenAutomations={() => view.setTab("automations")}
      onOpenDefinitionFile={studio.openDefinitionFile}
    />
  )
}

export function StudioWorkspace({
  props,
  studio,
  loaded,
}: {
  props: StudioProps
  studio: Studio
  loaded: LoadedFactory
}) {
  const { changes, settling, view } = studio
  const side = sideOf(props.panel, studio)
  const split = view.mode === "split"
  return (
    <div
      className="fac-workspace"
      data-side={side}
      data-no-inspector={split ? "true" : undefined}
      style={{ ["--fac-panel-w" as string]: `${view.panelWidth.width}px` }}
    >
      {settling.showsChanges && changes ? (
        <FactoryDiff files={changes.files} />
      ) : (
        <Drawing studio={studio} loaded={loaded} />
      )}
      {split ? null : <StudioSidePanel props={props} studio={studio} loaded={loaded} tab={side} />}
    </div>
  )
}
