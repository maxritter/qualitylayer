// The Studio of one factory: its header, and the tab that is open.
import { InfoIcon } from "lucide-react"
import { type ReactElement, useEffect } from "react"
import type { LocalAutomationRuntimeState } from "../../../factory-contracts.ts"
import { Button } from "../../components/ui/button.tsx"
import { FactoryAuthorDrawer } from "../FactoryAuthorDrawer.tsx"
import { FactoryAutomationsTab } from "../FactoryAutomationsTab.tsx"
import { FactoryDefinitionTab } from "../FactoryDefinitionTab.tsx"
import { FactoryPageEditor } from "../FactoryPageEditor.tsx"
import { FactoryRepoPick } from "../FactoryRepoSelect.tsx"
import { FactoryRunsTab } from "../FactoryRunsTab.tsx"
import { FactoryPagesContext } from "../factory-pages.ts"
import { StudioHeader } from "./StudioHeader.tsx"
import { StudioWorkspace } from "./StudioWorkspace.tsx"
import type { StudioProps } from "./studio-props.ts"
import { type LoadedFactory, loadedFactory } from "./studio-state.ts"
import { type Studio, useStudio } from "./use-studio.ts"

type TabProps = { props: StudioProps; studio: Studio; loaded: LoadedFactory }

function NotFound({ props: { navigate }, studio }: Pick<TabProps, "props" | "studio">) {
  const { notFoundId, project } = studio
  return (
    <div className="fac-empty" data-testid="factory-not-found">
      <strong>No factory has the name {notFoundId}</strong>
      <span className="fac-note">
        {project
          ? `Neither ${project.name} nor QualityLayer has it.`
          : "QualityLayer has none of that name."}{" "}
        Pick another one above, or go back to all factories.
      </span>
      <Button size="sm" variant="outline" onClick={() => navigate({})}>
        All factories
      </Button>
    </div>
  )
}

/** The page of a stage while it is edited; it takes the place of the drawing. */
function BlueprintTab(tab: TabProps) {
  const { pages } = tab.studio
  const stageId = pages?.editing
  const page = stageId ? pages.page(stageId) : null
  if (!pages || !stageId || !page) return <StudioWorkspace {...tab} />
  return (
    <FactoryPageEditor
      page={page}
      stageName={tab.loaded.spec.blueprint.stages[stageId]?.displayName ?? ""}
      standard={pages.standard}
      notice={pages.notice}
      blocks={pages.blocks}
      onChange={(text) => pages.onChange(stageId, text)}
      onSave={() => pages.onSave(stageId)}
      onClose={() => pages.onEdit(null)}
    />
  )
}

function RunsTab({ props: { onOpenTask }, studio, loaded }: TabProps) {
  return (
    <FactoryRunsTab
      spec={loaded.spec}
      runs={studio.runs}
      stageId={studio.view.runsStageId}
      onStage={studio.view.setRunsStageId}
      {...(onOpenTask ? { onOpenTask } : {})}
    />
  )
}

function AutomationsTab({ props, studio, loaded }: TabProps) {
  const { api, activeRef, scope, detail, view } = studio
  const { nav, navigate, projects } = props
  // A built-in or personal factory runs in any repository, so its switch needs one.
  const anywhere = loaded.spec.builtIn || scope.personal !== undefined
  const chosen = activeRef.projectId
  const only = anywhere && chosen === "" && projects.length === 1 ? projects[0]?.id : undefined
  useEffect(() => {
    if (only !== undefined) navigate({ ...nav, project: only, tab: "automations" }, true)
  }, [only, nav, navigate])

  function show(updated: LocalAutomationRuntimeState) {
    const { automationId } = updated
    detail.setAutomations((prev) =>
      prev.some((a) => a.automationId === automationId)
        ? prev.map((a) => (a.automationId === automationId ? updated : a))
        : [...prev, updated],
    )
  }

  async function setEnabled(automationId: string, enabled: boolean, digest: string) {
    show(await api.setAutomationEnabled(activeRef, automationId, enabled, digest))
  }

  async function runNow(automationId: string, digest: string) {
    const { result, item } = await api.runAutomation(activeRef, automationId, digest)
    show(item)
    return result
  }

  return (
    <FactoryAutomationsTab
      spec={loaded.spec}
      definitionDigest={detail.treeDigest}
      automations={detail.automations}
      repository={{
        chosen: chosen !== "",
        pick: anywhere ? (
          <div className="pg-scope">
            <FactoryRepoPick
              projects={projects}
              value={chosen}
              unchosen="Choose a repository"
              onChange={(project) => navigate({ ...nav, project, tab: "automations" }, true)}
            />
          </div>
        ) : null,
      }}
      onToggleEnabled={setEnabled}
      onTestTrigger={(automationId) => api.testTrigger(activeRef, automationId)}
      onRunNow={runNow}
      onHighlightStage={view.setHighlightedStageId}
      onOpenDefinitionFile={studio.openDefinitionFile}
      onOpenRefine={studio.askAgent}
    />
  )
}

function DefinitionTab({ props, studio, loaded }: TabProps) {
  const { api, scope, detail, definition, view, askAgent, openCopy } = studio
  return (
    <FactoryDefinitionTab
      scope={scope}
      spec={loaded.spec}
      files={definition.files}
      selectedFile={definition.selected}
      fileContent={definition.content}
      fileLoading={definition.loading}
      edited={definition.edited}
      saving={definition.saving}
      onEdit={definition.edit}
      onSave={async () => {
        if (await definition.save(detail.treeDigest)) await studio.refresh()
      }}
      components={detail.components}
      componentsApi={api.components}
      renderComponent={props.renderComponent}
      onSelectFile={(relPath) => void definition.open(relPath)}
      onRevealInBlueprint={(stageId) => {
        view.setTab("blueprint")
        view.setSelectedStageId(stageId)
      }}
      onCopyOrEject={async (mode) => openCopy(mode)}
      onNewComponent={() => view.setAuthorOpen(true)}
      onAsk={askAgent}
    />
  )
}

const TABS = {
  blueprint: BlueprintTab,
  runs: RunsTab,
  automations: AutomationsTab,
  definition: DefinitionTab,
} as const

/** The open tab, or why there is no factory to show. */
function StudioBody({ props, studio }: Pick<TabProps, "props" | "studio">) {
  const { notFoundId, loading, detail, view } = studio
  if (notFoundId) return <NotFound props={props} studio={studio} />
  if (loading && !detail.spec)
    return (
      <div className="fac-empty" role="status">
        Loading factory…
      </div>
    )
  const loaded = loadedFactory(studio)
  if (!loaded)
    return (
      <div className="fac-empty">
        <InfoIcon size={16} aria-hidden="true" />
        No factory found here.
      </div>
    )
  const Tab = TABS[view.tab]
  return <Tab props={props} studio={studio} loaded={loaded} />
}

export function FactoryStudio(props: StudioProps): ReactElement {
  const studio = useStudio(props)
  const { api, scope, view, pages } = studio
  return (
    <FactoryPagesContext.Provider value={pages}>
      <main className="fac-root" aria-label="Factories" data-testid="factory-studio-page">
        <StudioHeader props={props} studio={studio} />
        <StudioBody props={props} studio={studio} />
        {view.authorOpen ? (
          <FactoryAuthorDrawer scope={scope} api={api} onClose={() => view.setAuthorOpen(false)} />
        ) : null}
      </main>
    </FactoryPagesContext.Provider>
  )
}
