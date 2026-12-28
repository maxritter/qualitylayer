// The Blueprint tab: the drawing or the draft's text, with the settings or the agent beside it.
import { FactoryBlueprint } from "../FactoryBlueprint.tsx"
import { FactoryDiff } from "../FactoryDiff.tsx"
import { mistake } from "./last-valid.ts"
import { StudioSidePanel } from "./StudioSidePanel.tsx"
import type { StudioProps } from "./studio-props.ts"
import type { LoadedFactory } from "./studio-state.ts"
import type { Studio } from "./use-studio.ts"

function Drawing({
  studio,
  loaded: { spec, shownSpec },
}: {
  studio: Studio
  loaded: LoadedFactory
}) {
  const { api, activeRef, changes, stages, draftYaml, detail, runs, view, yaml, edits } = studio
  const line = spec.builtIn ? undefined : mistake(spec)?.line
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
      yamlReadOnly={spec.builtIn || changes !== null || studio.agentStarts}
      {...(line ? { yamlMistake: line } : {})}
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
  const split = view.mode === "split"
  return (
    <div
      className="fac-workspace"
      data-side={studio.side}
      data-no-inspector={split ? "true" : undefined}
      style={{ ["--fac-panel-w" as string]: `${view.panelWidth.width}px` }}
    >
      {settling.showsChanges && changes ? (
        <FactoryDiff files={changes.files} />
      ) : (
        <Drawing studio={studio} loaded={loaded} />
      )}
      {split ? null : <StudioSidePanel props={props} studio={studio} loaded={loaded} />}
    </div>
  )
}
