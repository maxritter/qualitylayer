// Factories: the directory of built-in blueprints and repository factories, and the Studio of one
// factory. The route owns which factory is open (no second copy of it here), so a slow response
// can never switch the page back to another factory (Astra #06). Unsaved YAML drafts live in a
// store of this browser keyed by checkout and factory, so leaving Factories or reloading keeps them
// (P0-08, P1-34). Asking for a change puts the agent beside the drawing, which then shows its draft.
import { type ReactElement, useCallback, useEffect, useState } from "react"
import type { ProjectLooks } from "../../core/project-look.ts"
import {
  type ComponentSectionView,
  type FactoryBrowserApi,
  type FactoryDiscoveryEntry,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import {
  factoryApi as defaultFactoryApi,
  type FactoryDraftApi,
  type StandardDefaultsApi,
} from "../api-factories.ts"
import type { FactoryStudioTab } from "../hooks-route.ts"
import { PageBoundary } from "../kit/PageBoundary.tsx"
import { keepRequest } from "../run/request-draft.ts"
import type { RunStanding } from "../run-standing.ts"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { projectLabel } from "../sidebar/project-model.ts"
import { type AskSettings, askScope } from "./FactoryAsk.tsx"
import { blueprintName, type StartFactory } from "./FactoryCards.tsx"
import { type CopyRequest, FactoryCopyDialog } from "./FactoryCopyDialog.tsx"
import { FactoryDirectoryView } from "./FactoryDirectoryView.tsx"
import { FactoryNewDrawer } from "./FactoryNewDrawer.tsx"
import { sortBuiltins } from "./factory-helpers.ts"
import { FactoryStudio } from "./studio/FactoryStudio.tsx"
import { panelKey, type SidePanel } from "./studio/studio-props.ts"
import "./factory.css"

export type FactoryNav = {
  factoryId?: string
  project?: string
  tab?: FactoryStudioTab
  scope?: string
}

export type FactoryProject = { id: string; name: string; checkoutId?: string }

export type FactoryPageProps = {
  /** The repository the page is scoped to; empty for built-in blueprints and personal defaults. */
  projectId: string
  projectName?: string
  /** The address named no repository: `projectId` is only where a factory of its own may stand. An
   * empty one that is not guessed names the person's own. */
  projectGuessed?: boolean
  checkoutId?: string
  initialFactoryId?: string
  runsRevision?: string
  /** Where each task stands on Home, by its run: what the lists of runs say, count and filter by. */
  standings?: ReadonlyMap<string, RunStanding>
  tab?: FactoryStudioTab
  /** Directory scope: "all", "builtin" or a project ID. */
  scope?: string
  /** With no factory in the route, show the directory instead of the repository's default. */
  showDirectory?: boolean
  projects?: readonly FactoryProject[]
  /** Factory a repository starts new tasks with. */
  defaultFor?: (projectId: string) => string
  api?: FactoryBrowserApi
  defaultsApi?: StandardDefaultsApi | null
  renderComponent?: (section: ComponentSectionView) => ReactElement | null
  /** Opens New task, or New review, with this factory chosen. */
  onNewTask?: StartFactory
  /** Moves the route. Without it the page keeps its own navigation (standalone mounts). */
  onNavigate?: (next: FactoryNav, replace?: boolean) => void
  onOpenTask?: (taskId: string) => void
  /** The drafts an agent works on; without it no agent starts from this page. */
  draftApi?: FactoryDraftApi | null
  /** Which agents this computer has and the person's defaults, for the first request. */
  agents?: AskSettings
  /** Saves a setting of this computer, e.g. a role's agent; without it the roles are read only. */
  onConfig?: (patch: unknown) => Promise<void>
}

function useNav(props: FactoryPageProps) {
  const fromProps: FactoryNav = {
    ...(props.initialFactoryId ? { factoryId: props.initialFactoryId } : {}),
    ...(props.projectId || props.projectGuessed === false ? { project: props.projectId } : {}),
    ...(props.tab ? { tab: props.tab } : {}),
    ...(props.scope ? { scope: props.scope } : {}),
  }
  const [internal, setInternal] = useState<FactoryNav>(fromProps)
  const controlled = props.onNavigate !== undefined
  const nav = controlled ? fromProps : internal
  const navigate = useCallback(
    (next: FactoryNav, replace?: boolean) => {
      if (props.onNavigate) props.onNavigate(next, replace)
      else setInternal(next)
    },
    [props.onNavigate],
  )
  return { nav, navigate }
}

function useBuiltins(api: FactoryBrowserApi): readonly FactoryDiscoveryEntry[] {
  const [builtins, setBuiltins] = useState<readonly FactoryDiscoveryEntry[]>([])
  useEffect(() => {
    let live = true
    api
      .list("builtin")
      .then((res) => {
        if (live) setBuiltins(sortBuiltins(res.factories.filter((f) => f.builtIn)))
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [api])

  return builtins
}

/** The registered repositories as the person named them, or the one a standalone page was opened for. */
function projectsOf(
  { projects = [], projectId, projectName, checkoutId }: FactoryPageProps,
  looks: ProjectLooks,
): FactoryProject[] {
  if (projects.length > 0 || !projectId)
    return projects.map((project) => ({ ...project, name: projectLabel(project, looks) }))
  return [{ id: projectId, name: projectName ?? projectId, ...(checkoutId ? { checkoutId } : {}) }]
}

type NewFactoryRequest = { projectId?: string; template?: string }

const newFactoryRequest = (projectId?: string, template?: string): NewFactoryRequest => ({
  ...(projectId ? { projectId } : {}),
  ...(template ? { template } : {}),
})

/** New factory and Copy, each over the page that asked for it. */
function FactoryDialogs({
  api,
  projects,
  builtins,
  newFactory,
  copyRequest,
  onNewFactory,
  onCopy,
  onOpen,
  onAskAgent,
}: {
  api: FactoryBrowserApi
  projects: readonly FactoryProject[]
  builtins: readonly FactoryDiscoveryEntry[]
  newFactory: NewFactoryRequest | null
  copyRequest: CopyRequest | null
  onNewFactory: (request: null) => void
  onCopy: (request: null) => void
  onOpen: (projectId: string, factoryId: string) => void
  onAskAgent: (projectId: string, factoryId: string) => void
}) {
  return (
    <>
      {newFactory ? (
        <FactoryNewDrawer
          api={api}
          projects={projects}
          builtins={builtins}
          {...(newFactory.projectId ? { initialProjectId: newFactory.projectId } : {})}
          {...(newFactory.template ? { initialTemplate: newFactory.template } : {})}
          onClose={() => onNewFactory(null)}
          onCreated={(projectId, factoryId) => {
            onNewFactory(null)
            onOpen(projectId, factoryId)
          }}
        />
      ) : null}
      {copyRequest ? (
        <FactoryCopyDialog
          request={copyRequest}
          projects={projects}
          api={api}
          onClose={() => onCopy(null)}
          onDone={(projectId, factoryId) => {
            const { ask } = copyRequest
            onCopy(null)
            onOpen(projectId, factoryId)
            if (!ask) return
            if (ask.seed) keepRequest(askScope(projectId, factoryId), ask.seed)
            onAskAgent(projectId, factoryId)
          }}
        />
      ) : null}
    </>
  )
}

function FactoryPageInner(props: FactoryPageProps): ReactElement {
  const { api = defaultFactoryApi, defaultsApi = null, onNewTask } = props
  const { nav, navigate } = useNav(props)
  const builtins = useBuiltins(api)
  const [newFactory, setNewFactory] = useState<NewFactoryRequest | null>(null)
  const [copyRequest, setCopyRequest] = useState<CopyRequest | null>(null)
  const [panel, setPanel] = useState<SidePanel | null>(null)
  const looks = useProjectLooks()
  const projects = projectsOf(props, looks)
  const defaultFor = props.defaultFor ?? (() => STANDARD_FACTORY_ID)

  const openFactory = (projectId: string, factoryId: string) =>
    navigate({ factoryId, project: projectId })
  const askAgent = (projectId: string, factoryId: string) =>
    setPanel({ factory: panelKey(projectId, factoryId), side: "ask" })
  const openNewFactory = (projectId?: string, template?: string) =>
    setNewFactory(newFactoryRequest(projectId, template))

  const copyFactory = (
    { id, name }: Pick<FactoryDiscoveryEntry, "id" | "name">,
    ask?: CopyRequest["ask"],
  ) => setCopyRequest({ mode: "copy", factoryId: id, factoryName: name, ...(ask ? { ask } : {}) })

  return (
    <>
      {props.showDirectory && !nav.factoryId ? (
        <FactoryDirectoryView
          api={api}
          scope={nav.scope ?? (nav.project || "all")}
          projects={projects}
          builtins={builtins}
          defaultFor={defaultFor}
          onScope={(scope) => navigate({ scope }, true)}
          onOpen={(factoryId, projectId, tab) =>
            navigate({
              factoryId,
              ...(projectId === undefined ? {} : { project: projectId }),
              ...(tab ? { tab } : {}),
            })
          }
          onNewFactory={openNewFactory}
          onCopy={copyFactory}
          onAsk={(entry) => {
            if (entry.builtIn || !entry.projectId) return copyFactory(entry, {})
            openFactory(entry.projectId, entry.id)
            askAgent(entry.projectId, entry.id)
          }}
          {...(onNewTask ? { onNewTask } : {})}
        />
      ) : (
        <FactoryStudio
          {...props}
          api={api}
          nav={nav}
          navigate={navigate}
          builtins={builtins}
          projects={projects}
          defaultFor={defaultFor}
          defaultsApi={defaultsApi}
          onNewFactory={openNewFactory}
          onCopy={setCopyRequest}
          panel={panel}
          onPanel={setPanel}
          onAskAbout={(id, ask) => {
            const name = builtins.find((b) => b.id === id)?.name ?? blueprintName(id)
            copyFactory({ id, name }, ask)
          }}
        />
      )}
      <FactoryDialogs
        api={api}
        projects={projects}
        builtins={builtins}
        newFactory={newFactory}
        copyRequest={copyRequest}
        onNewFactory={setNewFactory}
        onCopy={setCopyRequest}
        onOpen={openFactory}
        onAskAgent={askAgent}
      />
    </>
  )
}

export function FactoryPage(props: FactoryPageProps): ReactElement {
  return (
    <PageBoundary
      kind="library"
      title="This factory could not be shown"
      page={`${props.projectId}:${props.initialFactoryId ?? ""}`}
    >
      <FactoryPageInner {...props} />
    </PageBoundary>
  )
}
