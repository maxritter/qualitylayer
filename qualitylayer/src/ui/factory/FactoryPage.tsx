// Factories: the directory of built-in blueprints and repository factories, and the Studio of one
// factory. The route owns which factory is open (no second copy of it here), so a slow response
// can never switch the page back to another factory (Astra #06). Unsaved YAML drafts live in a
// store of this browser keyed by checkout and factory, so leaving Factories or reloading keeps them
// (P0-08, P1-34). Asking for a change puts the agent beside the drawing, which then shows its draft.
import { CheckIcon, InfoIcon } from "lucide-react"
import {
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import {
  type ComponentDescriptor,
  type ComponentGrant,
  type ComponentScope,
  type ComponentSectionView,
  type FactoryBrowserApi,
  type FactoryDiscoveryEntry,
  type FactoryRef,
  type FactoryRunRow,
  type FactorySpec,
  type FactoryStageDef,
  type FactoryTeammateReadiness,
  type LocalAutomationRuntimeState,
  type MemoryStagePolicy,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import {
  factoryApi as defaultFactoryApi,
  type FactoryDraftApi,
  type StandardDefaultsApi,
} from "../api-factories.ts"
import { factoryRunFor, isLiveRun } from "../app-runs.ts"
import { Button } from "../components/ui/button.tsx"
import type { FactoryStudioTab } from "../hooks-route.ts"
import { PageBoundary } from "../kit/PageBoundary.tsx"
import { factoryAskKey, sendQuickAsk } from "../quick-ask/deliver.ts"
import { Resizer, useStoredWidth } from "../Resizer.tsx"
import { keepRequest } from "../run/request-draft.ts"
import { useOptionalRuns } from "../run-context.tsx"
import type { RunStanding } from "../run-standing.ts"
import { drawnStages } from "./draft-marks.ts"
import { type AskSettings, askScope, FactoryAgentPanel } from "./FactoryAgentPanel.tsx"
import { FactoryAuthorDrawer } from "./FactoryAuthorDrawer.tsx"
import { FactoryAutomationsTab } from "./FactoryAutomationsTab.tsx"
import { type BlueprintMode, FactoryBlueprint } from "./FactoryBlueprint.tsx"
import type { StartFactory } from "./FactoryCards.tsx"
import { blueprintName } from "./FactoryCards.tsx"
import { type CopyRequest, FactoryCopyDialog } from "./FactoryCopyDialog.tsx"
import { FactoryDefinitionTab } from "./FactoryDefinitionTab.tsx"
import { FactoryDiff } from "./FactoryDiff.tsx"
import { FactoryDirectory } from "./FactoryDirectory.tsx"
import { FactoryDraftBar } from "./FactoryDraftBar.tsx"
import { FactoryInspector } from "./FactoryInspector.tsx"
import { FactoryNewDrawer } from "./FactoryNewDrawer.tsx"
import { FactoryPageEditor } from "./FactoryPageEditor.tsx"
import { FactoryReadinessBar } from "./FactoryReadinessBar.tsx"
import { FactoryRunsTab } from "./FactoryRunsTab.tsx"
import { FactorySide } from "./FactorySide.tsx"
import { FactoryStagePreviewModal } from "./FactoryStagePreviewModal.tsx"
import { FactoryStandardConfig } from "./FactoryStandardConfig.tsx"
import { FactoryStudioHead } from "./FactoryStudioHead.tsx"
import {
  clearDraft,
  draftedFactoryIds,
  draftsVersion,
  getDraft,
  draftKey as makeDraftKey,
  setDraft,
  subscribeDrafts,
} from "./factory-drafts.ts"
import {
  sortBuiltins,
  updateParameterDefaultInYaml,
  updateStageMemoryInYaml,
} from "./factory-helpers.ts"
import { FactoryPagesContext } from "./factory-pages.ts"
import { shownRuns } from "./run-status.ts"
import { useFactoryDraft } from "./use-factory-draft.ts"
import { useFactoryPages } from "./use-factory-pages.tsx"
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
  /** @deprecated The route is the source of truth; use onNavigate. */
  onSelectFactory?: (ref: FactoryRef) => void
  /** Opens New task, or New review, with this factory chosen. */
  onNewTask?: StartFactory
  /** Moves the route. Without it the page keeps its own navigation (standalone mounts). */
  onNavigate?: (next: FactoryNav, replace?: boolean) => void
  onOpenTask?: (taskId: string) => void
  /** The drafts an agent works on; without it no agent starts from this page. */
  draftApi?: FactoryDraftApi | null
  /** Which agents this computer has and the person's defaults, for the first request. */
  agents?: AskSettings
}

/** The side panel of one factory: its Config, or the agent. */
type SidePanel = { factory: string; tab: "config" | "agent" }
type AskAgent = (seed?: string) => void

function useDraftsVersion(): number {
  return useSyncExternalStore(subscribeDrafts, draftsVersion, draftsVersion)
}

async function settle<T>(promise: Promise<T>, fallback: T): Promise<T> {
  try {
    return await promise
  } catch {
    return fallback
  }
}

function useNav(props: FactoryPageProps) {
  const fromProps: FactoryNav = {
    ...(props.initialFactoryId ? { factoryId: props.initialFactoryId } : {}),
    ...(props.projectId ? { project: props.projectId } : {}),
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

function FactoryPageInner(props: FactoryPageProps): ReactElement {
  const { api = defaultFactoryApi, projects = [], defaultsApi = null } = props
  const { nav, navigate } = useNav(props)
  const [builtins, setBuiltins] = useState<readonly FactoryDiscoveryEntry[]>([])
  const [newFactory, setNewFactory] = useState<{ projectId?: string; template?: string } | null>(
    null,
  )
  const [copyRequest, setCopyRequest] = useState<CopyRequest | null>(null)
  const [panel, setPanel] = useState<SidePanel | null>(null)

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

  const projectList: FactoryProject[] =
    projects.length > 0
      ? [...projects]
      : props.projectId
        ? [
            {
              id: props.projectId,
              name: props.projectName ?? props.projectId,
              ...(props.checkoutId ? { checkoutId: props.checkoutId } : {}),
            },
          ]
        : []
  const defaultFor = props.defaultFor ?? (() => STANDARD_FACTORY_ID)

  const askAgent = (factoryId: string, projectId: string) =>
    setPanel({ factory: `${projectId} ${factoryId}`, tab: "agent" })

  const dialogs = (
    <>
      {newFactory ? (
        <FactoryNewDrawer
          api={api}
          projects={projectList}
          builtins={builtins}
          {...(newFactory.projectId ? { initialProjectId: newFactory.projectId } : {})}
          {...(newFactory.template ? { initialTemplate: newFactory.template } : {})}
          onClose={() => setNewFactory(null)}
          onCreated={(projectId, factoryId) => {
            setNewFactory(null)
            navigate({ factoryId, project: projectId })
          }}
        />
      ) : null}
      {copyRequest ? (
        <FactoryCopyDialog
          request={copyRequest}
          projects={projectList}
          api={api}
          onClose={() => setCopyRequest(null)}
          onDone={(projectId, factoryId) => {
            const { ask } = copyRequest
            setCopyRequest(null)
            navigate({ factoryId, project: projectId })
            if (!ask) return
            if (ask.seed) keepRequest(askScope(projectId, factoryId), ask.seed)
            askAgent(factoryId, projectId)
          }}
        />
      ) : null}
    </>
  )

  const copyBuiltin = (factoryId: string, ask?: CopyRequest["ask"]) => {
    const entry = builtins.find((b) => b.id === factoryId)
    setCopyRequest({
      mode: "copy",
      factoryId,
      factoryName: entry?.name ?? blueprintName(factoryId),
      ...(ask ? { ask } : {}),
    })
  }

  if (props.showDirectory && !nav.factoryId) {
    return (
      <>
        <DirectoryView
          api={api}
          scope={nav.scope ?? (nav.project ? nav.project : "all")}
          projects={projectList}
          builtins={builtins}
          defaultFor={defaultFor}
          onScope={(scope) => navigate({ scope }, true)}
          onOpen={(factoryId, projectId, tab) =>
            navigate({
              factoryId,
              ...(projectId ? { project: projectId } : {}),
              ...(tab ? { tab } : {}),
            })
          }
          onNewFactory={(projectId, template) =>
            setNewFactory({
              ...(projectId ? { projectId } : {}),
              ...(template ? { template } : {}),
            })
          }
          onCopy={copyBuiltin}
          onAsk={(entry) => {
            if (entry.builtIn || !entry.projectId) return copyBuiltin(entry.id, {})
            navigate({ factoryId: entry.id, project: entry.projectId })
            askAgent(entry.id, entry.projectId)
          }}
          {...(props.onNewTask ? { onNewTask: props.onNewTask } : {})}
        />
        {dialogs}
      </>
    )
  }

  return (
    <>
      <Studio
        {...props}
        api={api}
        nav={nav}
        navigate={navigate}
        builtins={builtins}
        projects={projectList}
        defaultFor={defaultFor}
        defaultsApi={defaultsApi}
        onNewFactory={(projectId) => setNewFactory(projectId ? { projectId } : {})}
        onCopy={(request) => setCopyRequest(request)}
        panel={panel}
        onPanel={setPanel}
        onAskAbout={copyBuiltin}
      />
      {dialogs}
    </>
  )
}

function DirectoryView({
  api,
  scope,
  projects,
  builtins,
  defaultFor,
  onScope,
  onOpen,
  onNewFactory,
  onCopy,
  onAsk,
  onNewTask,
}: {
  api: FactoryBrowserApi
  scope: string
  projects: readonly FactoryProject[]
  builtins: readonly FactoryDiscoveryEntry[]
  defaultFor: (projectId: string) => string
  onScope: (scope: string) => void
  onOpen: (factoryId: string, projectId?: string, tab?: "runs") => void
  onNewFactory: (projectId?: string, template?: string) => void
  onNewTask?: StartFactory
  onCopy: (factoryId: string) => void
  onAsk: (entry: FactoryDiscoveryEntry) => void
}) {
  const [repoFactories, setRepoFactories] = useState<readonly FactoryDiscoveryEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [epoch, setEpoch] = useState(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: epoch re-runs the load on Retry
  useEffect(() => {
    let live = true
    setLoading(true)
    api
      .list("all")
      .then((listed) => {
        if (!live) return
        setRepoFactories(listed.factories.filter((f) => !f.builtIn && f.projectId))
        setError(null)
      })
      .catch(
        (err) => live && setError(err instanceof Error ? err.message : "Could not list factories."),
      )
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [api, epoch])

  return (
    <FactoryDirectory
      scope={scope}
      projects={projects}
      builtins={builtins}
      repoFactories={repoFactories}
      defaultFor={defaultFor}
      loading={loading}
      error={error}
      onScope={onScope}
      onOpen={onOpen}
      onNewFactory={onNewFactory}
      onCopy={onCopy}
      onAsk={onAsk}
      {...(onNewTask ? { onNewTask } : {})}
      onRetry={() => setEpoch((n) => n + 1)}
    />
  )
}

type StudioProps = FactoryPageProps & {
  api: FactoryBrowserApi
  nav: FactoryNav
  navigate: (next: FactoryNav, replace?: boolean) => void
  builtins: readonly FactoryDiscoveryEntry[]
  projects: readonly FactoryProject[]
  defaultFor: (projectId: string) => string
  defaultsApi: StandardDefaultsApi | null
  onNewFactory: (projectId?: string) => void
  onCopy: (request: CopyRequest) => void
  panel: SidePanel | null
  onPanel: (panel: SidePanel) => void
  /** A built-in factory is copied to a repository first; its agent works on the copy. */
  onAskAbout: (factoryId: string, ask: CopyRequest["ask"]) => void
}

const NO_AGENTS: AskSettings = { config: null, installed: null }

function Studio({
  api,
  nav,
  navigate,
  projects,
  defaultFor,
  defaultsApi,
  checkoutId: initialCheckoutId,
  runsRevision,
  standings,
  renderComponent,
  onOpenTask,
  onNewTask,
  onNewFactory,
  onCopy,
  draftApi = null,
  agents = NO_AGENTS,
  panel: sidePanel,
  onPanel,
  onAskAbout,
}: StudioProps): ReactElement {
  const projectId = nav.project ?? ""
  const project = projects.find((p) => p.id === projectId)
  const requestedCheckout = project?.checkoutId ?? initialCheckoutId
  const [resolvedCheckoutId, setResolvedCheckoutId] = useState(requestedCheckout ?? "")
  const [factories, setFactories] = useState<readonly FactoryDiscoveryEntry[]>([])
  const [listedDefault, setListedDefault] = useState<string | null>(null)
  const [listed, setListed] = useState(false)
  const activeFactoryId = nav.factoryId ?? listedDefault ?? ""
  const [notFoundId, setNotFoundId] = useState<string | null>(null)
  const [spec, setSpec] = useState<FactorySpec | null>(null)
  const [readiness, setReadiness] = useState<FactoryTeammateReadiness | null>(null)
  const [treeDigest, setTreeDigest] = useState("")
  const [runs, setRuns] = useState<readonly FactoryRunRow[]>([])
  const shown = shownRuns(runs, standings)
  const [automations, setAutomations] = useState<readonly LocalAutomationRuntimeState[]>([])
  const [components, setComponents] = useState<readonly ComponentDescriptor[]>([])
  const [grants, setGrants] = useState<readonly ComponentGrant[]>([])
  const [grantsEpoch, setGrantsEpoch] = useState(0)

  const tab: FactoryStudioTab = nav.tab ?? "blueprint"
  const [blueprintMode, setBlueprintMode] = useState<BlueprintMode>("visual")
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null)
  const [highlightedStageId, setHighlightedStageId] = useState<string | null>(null)
  const [runsStageId, setRunsStageId] = useState<string | null>(null)

  const [yamlContent, setYamlContent] = useState("")
  const [yamlDigest, setYamlDigest] = useState<string | null>(null)
  const [yamlLoading, setYamlLoading] = useState(false)
  const [defFiles, setDefFiles] = useState<readonly string[]>([])
  const [selectedDefFile, setSelectedDefFile] = useState("factory.yaml")
  const [defFileContent, setDefFileContent] = useState("")
  const [defFileLoading, setDefFileLoading] = useState(false)

  const [paramValues, setParamValues] = useState<Record<string, string | boolean | number>>({})
  const [previewStage, setPreviewStage] = useState<FactoryStageDef | null>(null)
  const [component, setComponent] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const panel = useStoredWidth("qualitylayer-factory-config-width", 420, 320, 560)

  const listReqRef = useRef(0)
  const detailReqRef = useRef(0)
  const yamlReqRef = useRef(0)
  const fileReqRef = useRef(0)

  useDraftsVersion()
  const activeRef: FactoryRef = useMemo(
    () => ({ projectId, checkoutId: resolvedCheckoutId, factoryId: activeFactoryId }),
    [activeFactoryId, projectId, resolvedCheckoutId],
  )
  const draftKey = makeDraftKey(projectId, resolvedCheckoutId, activeFactoryId)
  const draft = getDraft(draftKey)
  const dirty = draft !== undefined
  const drafted = draftedFactoryIds(projectId, resolvedCheckoutId)
  const scope: ComponentScope = useMemo(
    () => ({ projectId, checkoutId: resolvedCheckoutId }),
    [projectId, resolvedCheckoutId],
  )
  const isStandard = activeFactoryId === STANDARD_FACTORY_ID
  const refresh = useRef(() => {})
  const pages = useFactoryPages({
    api,
    activeRef,
    scope,
    spec,
    treeDigest,
    components,
    onSaved: () => refresh.current(),
    onError: setError,
  })
  const editedPage = pages?.editing ? pages.page(pages.editing) : null

  // The agent beside the drawing and the draft it works on.
  const agentRuns = useOptionalRuns()
  const newestRun = factoryRunFor(agentRuns?.runs ?? [], activeRef)
  const live = newestRun !== undefined && isLiveRun(newestRun)
  const asked = useFactoryDraft(
    draftApi,
    activeRef,
    `${newestRun?.id}:${newestRun?.generation}:${newestRun?.status}:${newestRun?.eventSequence}`,
  )
  const agentDraft = asked.draft
  const agentRun = live || agentDraft ? newestRun : undefined
  const [showsChanges, setShowsChanges] = useState(false)
  const [moved, setMoved] = useState<readonly string[]>([])
  const [settling, setSettling] = useState(false)
  const panelKey = `${projectId} ${activeFactoryId}`
  const chosenPanel = sidePanel?.factory === panelKey ? sidePanel : null
  const sideTab = chosenPanel?.tab ?? (agentRun || agentDraft ? "agent" : "config")

  const refreshList = useCallback(async () => {
    const reqId = ++listReqRef.current
    const [own, shipped] = await Promise.all([
      projectId ? api.list(projectId, requestedCheckout) : Promise.resolve(null),
      settle(api.list("builtin"), { checkoutId: "", factories: [], defaultFactory: "" }),
    ])
    if (reqId !== listReqRef.current) return
    const merged = new Map<string, FactoryDiscoveryEntry>()
    for (const entry of sortBuiltins(shipped.factories)) merged.set(entry.id, entry)
    for (const entry of own?.factories ?? []) merged.set(entry.id, entry)
    setResolvedCheckoutId(own?.checkoutId ?? "")
    setFactories([...merged.values()])
    setListedDefault(own?.defaultFactory || STANDARD_FACTORY_ID)
    setListed(true)
  }, [api, projectId, requestedCheckout])

  useEffect(() => {
    refreshList().catch((err) => {
      setError(err instanceof Error ? err.message : "Could not list factories.")
      setLoading(false)
    })
  }, [refreshList])

  // A factory missing from the listing is reported, never silently replaced by another one.
  useEffect(() => {
    if (!listed || !activeFactoryId) return
    setNotFoundId(factories.some((f) => f.id === activeFactoryId) ? null : activeFactoryId)
  }, [activeFactoryId, factories, listed])

  const refreshActiveFactory = useCallback(
    async (ref: FactoryRef) => {
      const reqId = ++detailReqRef.current
      setLoading(true)
      setError(null)
      try {
        const [detail, autoData, compData, grantData] = await Promise.all([
          api.get(ref),
          // Automations, components and grants belong to a repository; built-ins have none here.
          ref.projectId ? settle(api.automations(ref), { items: [] }) : { items: [] },
          ref.projectId
            ? settle(
                api.components.list({ projectId: ref.projectId, checkoutId: ref.checkoutId }),
                { components: [], catalogDigest: "" },
              )
            : { components: [], catalogDigest: "" },
          ref.projectId
            ? settle(
                api.components.grants({ projectId: ref.projectId, checkoutId: ref.checkoutId }),
                { grants: [], epoch: 0 },
              )
            : { grants: [], epoch: 0 },
        ])
        if (reqId !== detailReqRef.current) return
        setSpec(detail.spec)
        setReadiness(detail.readiness)
        setTreeDigest(detail.treeDigest)
        setAutomations(autoData.items)
        setComponents(compData.components)
        setGrants(grantData.grants)
        setGrantsEpoch(grantData.epoch)
        const defaults: Record<string, string | boolean | number> = {}
        for (const [id, def] of Object.entries(detail.spec.parameters)) defaults[id] = def.default
        setParamValues(defaults)
      } catch (err) {
        if (reqId !== detailReqRef.current) return
        setError(err instanceof Error ? err.message : "Could not load factory.")
      } finally {
        if (reqId === detailReqRef.current) setLoading(false)
      }
    },
    [api],
  )

  refresh.current = () => void refreshActiveFactory(activeRef)

  // Switching factory: forget everything of the previous one before its replacement loads.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the factory identity only
  useEffect(() => {
    detailReqRef.current += 1
    yamlReqRef.current += 1
    fileReqRef.current += 1
    setSpec(null)
    setRuns([])
    setReadiness(null)
    setSelectedStageId(null)
    setHighlightedStageId(null)
    setRunsStageId(null)
    setSelectedDefFile("factory.yaml")
    setDefFiles([])
    setDefFileContent("")
    setYamlContent("")
    setYamlDigest(null)
    setError(null)
    setShowsChanges(false)
    setMoved([])
  }, [activeFactoryId, projectId])

  useEffect(() => {
    if (!listed || !activeFactoryId || notFoundId) return
    void refreshActiveFactory(activeRef)
  }, [activeRef, activeFactoryId, listed, notFoundId, refreshActiveFactory])

  // Follow the App's task updates without reloading the editor or polling the server.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runsRevision invalidates the run list
  useEffect(() => {
    if (!listed || !activeFactoryId || notFoundId) return
    let current = true
    void settle(api.runs(activeRef), { runs: [] }).then((data) => {
      if (!current) return
      setRuns(data.runs)
    })
    return () => {
      current = false
    }
  }, [activeRef, activeFactoryId, listed, notFoundId, api, runsRevision])

  const loadYamlFile = useCallback(
    async (forceDisk = false) => {
      if (!listed || !activeFactoryId || notFoundId) return
      const key = makeDraftKey(projectId, resolvedCheckoutId, activeFactoryId)
      const cached = forceDisk ? undefined : getDraft(key)
      if (cached) {
        setYamlContent(cached.content)
        setYamlDigest(cached.baseDigest)
        return
      }
      const reqId = ++yamlReqRef.current
      setYamlLoading(true)
      try {
        const file = await api.readFile(activeRef, "factory.yaml")
        if (reqId !== yamlReqRef.current) return
        // An edit made while the file was loading wins over the disk copy.
        const edited = forceDisk ? undefined : getDraft(key)
        setDefFiles(file.files)
        if (edited) {
          setYamlContent(edited.content)
          setYamlDigest(edited.baseDigest ?? file.digest)
          return
        }
        setYamlContent(file.content)
        setYamlDigest(file.digest)
        setDefFiles(file.files)
        if (selectedDefFile === "factory.yaml") setDefFileContent(file.content)
        if (forceDisk) clearDraft(key)
      } catch (err) {
        if (reqId !== yamlReqRef.current) return
        setError(err instanceof Error ? err.message : "Could not read factory.yaml.")
      } finally {
        if (reqId === yamlReqRef.current) setYamlLoading(false)
      }
    },
    [
      activeFactoryId,
      activeRef,
      api,
      listed,
      notFoundId,
      projectId,
      resolvedCheckoutId,
      selectedDefFile,
    ],
  )

  useEffect(() => {
    if (!listed || !activeFactoryId || notFoundId) return
    if (blueprintMode !== "visual" || tab === "definition" || dirty) void loadYamlFile(false)
  }, [activeFactoryId, blueprintMode, dirty, listed, loadYamlFile, notFoundId, tab])

  const loadDefinitionFile = useCallback(
    async (relPath: string) => {
      const reqId = ++fileReqRef.current
      setSelectedDefFile(relPath)
      setDefFileLoading(true)
      try {
        const file = await api.readFile(activeRef, relPath)
        if (reqId !== fileReqRef.current) return
        setDefFileContent(file.content)
        setDefFiles(file.files)
      } catch (err) {
        if (reqId !== fileReqRef.current) return
        setError(err instanceof Error ? err.message : `Could not read ${relPath}.`)
      } finally {
        if (reqId === fileReqRef.current) setDefFileLoading(false)
      }
    },
    [activeRef, api],
  )

  function selectFactory(nextId: string) {
    if (nextId === activeFactoryId) return
    navigate({ factoryId: nextId, ...(projectId ? { project: projectId } : {}) })
  }

  function setTab(next: FactoryStudioTab) {
    navigate({ ...nav, factoryId: activeFactoryId, tab: next }, true)
  }

  function handleYamlChange(next: string) {
    // A read still in flight must not replace what the person is typing.
    yamlReqRef.current += 1
    setYamlLoading(false)
    setYamlContent(next)
    setDraft(draftKey, { content: next, baseDigest: draft?.baseDigest ?? yamlDigest })
  }

  async function ensureYamlLoaded(): Promise<{ content: string; digest: string | null }> {
    const cached = getDraft(draftKey)
    if (cached) return { content: cached.content, digest: cached.baseDigest }
    if (yamlContent) return { content: yamlContent, digest: yamlDigest }
    const file = await api.readFile(activeRef, "factory.yaml")
    setYamlContent(file.content)
    setYamlDigest(file.digest)
    setDefFiles(file.files)
    return { content: file.content, digest: file.digest }
  }

  async function commitYaml(): Promise<
    | { saved: true }
    | {
        conflict: true
        conflicts: ReadonlyArray<{ relPath: string; diskDigest: string; diskContent: string }>
      }
  > {
    const current = getDraft(draftKey)
    const content = current?.content ?? yamlContent
    const expected = current?.baseDigest ?? yamlDigest
    const res = await api.commitDraft({
      ref: activeRef,
      baseTreeDigest: treeDigest,
      files: [{ relPath: "factory.yaml", expectedDigest: expected, content }],
    })
    if ("conflict" in res) return res
    clearDraft(draftKey)
    setTreeDigest(res.treeDigest)
    setSpec(res.spec)
    setReadiness((prev) => (prev ? { ...prev, gitVisibility: res.gitVisibility } : prev))
    // Refresh the digest so a second save never fails on a stale expected digest.
    const latest = await api.readFile(activeRef, "factory.yaml").catch(() => null)
    if (latest) {
      setYamlDigest(latest.digest)
      setYamlContent(latest.content)
    }
    return { saved: true }
  }

  async function handleSaveActiveDraft() {
    const res = await commitYaml()
    if ("conflict" in res) setError("factory.yaml changed on disk. Open Split or YAML to compare.")
  }

  async function handleParamChange(id: string, value: string | boolean | number) {
    if (!spec || spec.builtIn) return
    setParamValues((prev) => ({ ...prev, [id]: value }))
    try {
      const loaded = await ensureYamlLoaded()
      const updatedYaml = updateParameterDefaultInYaml(loaded.content, id, value)
      setYamlContent(updatedYaml)
      setYamlDigest(loaded.digest)
      setDraft(draftKey, { content: updatedYaml, baseDigest: loaded.digest })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not stage parameter edit.")
    }
  }

  async function handleMemoryPolicyChange(stageId: string, policy: MemoryStagePolicy) {
    if (!spec || spec.builtIn) return
    const existing = spec.blueprint.stages[stageId]
    if (!existing) return
    setSpec({
      ...spec,
      blueprint: {
        ...spec.blueprint,
        stages: { ...spec.blueprint.stages, [stageId]: { ...existing, memory: policy } },
      },
    })
    if (policy === "auto" || policy === "read-only" || policy === "off") {
      try {
        const loaded = await ensureYamlLoaded()
        const updatedYaml = updateStageMemoryInYaml(loaded.content, stageId, policy)
        setYamlContent(updatedYaml)
        setYamlDigest(loaded.digest)
        setDraft(draftKey, { content: updatedYaml, baseDigest: loaded.digest })
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not stage memory policy edit.")
      }
    }
  }

  const askAgent: AskAgent = (seed) => {
    if (spec?.builtIn) return onAskAbout(activeFactoryId, seed ? { seed } : {})
    if (tab !== "blueprint") setTab("blueprint")
    if (blueprintMode === "split") setBlueprintMode("visual")
    if (seed) return void tellAgent(seed)
    onPanel({ factory: panelKey, tab: "agent" })
  }

  /** The person's own unsaved YAML becomes the start of the agent's draft. */
  async function beginDraft() {
    const own = getDraft(draftKey)
    if (!own || !draftApi) return
    await draftApi.begin(activeRef, own.content, own.baseDigest ?? yamlDigest)
    clearDraft(draftKey)
  }

  async function settleDraft(step: (drafts: FactoryDraftApi) => Promise<void>) {
    if (!draftApi) return
    setSettling(true)
    setError(null)
    try {
      await step(draftApi)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The draft could not be saved.")
    } finally {
      setSettling(false)
    }
  }

  const saveAgentDraft = (over: boolean) =>
    settleDraft(async (drafts) => {
      const result = await drafts.save(activeRef, over)
      setMoved("moved" in result ? result.moved : [])
      if ("saved" in result) {
        setShowsChanges(false)
        await Promise.all([refreshActiveFactory(activeRef), loadYamlFile()])
      }
      await asked.reload()
    })

  const discardAgentDraft = () =>
    settleDraft(async (drafts) => {
      if (live && newestRun)
        await agentRuns?.control(newestRun.id, {
          action: "stop",
          generation: newestRun.generation,
        })
      await drafts.discard(activeRef)
      setShowsChanges(false)
      setMoved([])
      await asked.reload()
    })

  /** Sends words to the open session; without one they wait on the card that starts an agent. */
  async function tellAgent(text: string): Promise<boolean> {
    onPanel({ factory: panelKey, tab: "agent" })
    if (tab !== "blueprint") setTab("blueprint")
    if (!live) {
      keepRequest(askScope(projectId, activeFactoryId), text)
      return false
    }
    const key = factoryAskKey({
      project: projectId,
      checkout: resolvedCheckoutId,
      factory: activeFactoryId,
    })
    const sent = await sendQuickAsk(key, { id: crypto.randomUUID(), text, files: [] })
    if (sent.status === "failed") setError(sent.reason)
    return sent.status !== "failed"
  }

  const mergeAgentDraft = () =>
    settleDraft(async (drafts) => {
      const asksFor = `${moved.join(", ")} changed in the repository since this draft began. Compare the live factory with the draft and bring those changes into the draft.`
      if (!(await tellAgent(asksFor))) return
      await drafts.merge(activeRef)
      setMoved([])
      await asked.reload()
    })

  function openCopy(mode: "copy" | "eject") {
    if (!spec) return
    onCopy({
      mode,
      factoryId: activeFactoryId,
      factoryName: spec.name,
      ...(spec.builtIn ? {} : { sourceProjectId: projectId }),
      ...(spec.extendsRef ? { extendsRef: spec.extendsRef } : {}),
    })
  }

  const shownSpec = asked.spec ?? spec
  const stages =
    spec && agentDraft && asked.spec ? drawnStages(spec, asked.spec, agentDraft.files) : undefined
  const changes = agentDraft && agentDraft.files.length > 0 ? agentDraft : null
  const draftYaml = agentDraft?.files.find((file) => file.relPath === "factory.yaml")?.after
  const selectedStage = selectedStageId
    ? (shownSpec?.blueprint.stages[selectedStageId] ?? null)
    : null

  const preview = factories.find((entry) => entry.id === activeFactoryId)?.preview

  const standardConfig =
    spec && isStandard ? (
      <FactoryStandardConfig
        spec={spec}
        readiness={readiness}
        project={
          project
            ? {
                id: project.id,
                name: project.name,
                ...(resolvedCheckoutId ? { checkoutId: resolvedCheckoutId } : {}),
                usesStandard: defaultFor(project.id) === STANDARD_FACTORY_ID,
              }
            : null
        }
        api={defaultsApi}
        stageFilter={selectedStageId ?? ""}
        onStageFilter={(stageId) => setSelectedStageId(stageId || null)}
        onSpecChange={setSpec}
        onRefineWithAgent={() => askAgent()}
        onCopyToRepository={() => openCopy("copy")}
      />
    ) : null

  const configStatus =
    isStandard && defaultsApi ? (
      <span className="fac-saved">
        <CheckIcon size={12} aria-hidden="true" />
        Saves as you change
      </span>
    ) : spec?.builtIn ? (
      <span className="fac-saved">Read-only</span>
    ) : null

  const studio = (
    <main className="fac-root" aria-label="Factories" data-testid="factory-studio-page">
      <FactoryStudioHead
        factoryId={activeFactoryId || STANDARD_FACTORY_ID}
        factories={factories}
        drafted={drafted}
        spec={spec}
        readiness={readiness}
        project={project}
        projects={projects}
        defaultFor={defaultFor}
        {...(requestedCheckout ? { checkoutId: requestedCheckout } : {})}
        tab={tab}
        onTab={setTab}
        onBack={() => navigate(projectId ? { scope: projectId } : {})}
        onSelect={selectFactory}
        onDefaultsFor={(next) =>
          navigate({
            factoryId: STANDARD_FACTORY_ID,
            ...(next ? { project: next } : {}),
            ...(nav.tab ? { tab: nav.tab } : {}),
          })
        }
        onNewFactory={() => onNewFactory(projectId || undefined)}
        {...(onNewTask ? { onNewTask } : {})}
        onCopy={() => openCopy("copy")}
        onAsk={() => askAgent()}
      />

      {changes ? (
        <FactoryDraftBar
          draft={changes}
          stages={stages ?? []}
          moved={moved}
          showsChanges={showsChanges && tab === "blueprint"}
          busy={settling}
          agentWorks={live}
          onShowChanges={() => {
            setShowsChanges(tab !== "blueprint" || !showsChanges)
            if (tab !== "blueprint") setTab("blueprint")
          }}
          onAsk={(text) => void tellAgent(text)}
          {...(live ? { onMerge: () => void mergeAgentDraft() } : {})}
          onSave={(over) => void saveAgentDraft(over)}
          onDiscard={() => void discardAgentDraft()}
        />
      ) : null}

      {spec && readiness && !changes ? (
        <FactoryReadinessBar
          spec={spec}
          readiness={readiness}
          onApplyGitignorePatch={async () => {
            try {
              await api.applyGitignorePatch(
                activeRef,
                readiness.gitVisibility.gitignoreDigest ?? null,
              )
            } finally {
              await refreshActiveFactory(activeRef)
            }
          }}
          onOpenConsent={() => {
            setTab("blueprint")
            onPanel({ factory: panelKey, tab: "config" })
          }}
          commandConsent={{
            prepare: ({ kind, id, digest }) =>
              api.components.prepareConsent(scope, {
                kind: kind as ComponentGrant["kind"],
                id,
                digest,
                expectedEpoch: grantsEpoch,
              }),
            confirm: async ({ challenge, digest }) => {
              await api.components.confirmConsent(scope, {
                challenge,
                digest,
                expectedEpoch: grantsEpoch,
              })
              await refreshActiveFactory(activeRef)
            },
          }}
        />
      ) : null}

      {(error ?? asked.problem) ? (
        <div style={{ padding: "10px 16px" }}>
          <div className="fac-error" role="alert">
            <span>{error ?? asked.problem}</span>
            <Button size="xs" variant="outline" onClick={() => refreshActiveFactory(activeRef)}>
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      {notFoundId ? (
        <div className="fac-empty" data-testid="factory-not-found">
          <strong>Factory not found: {notFoundId}</strong>
          <span className="fac-note">
            {project
              ? `${project.name} does not contain this factory.`
              : "This factory is not available."}{" "}
            Pick another one above, or go back to all factories.
          </span>
          <Button size="sm" variant="outline" onClick={() => navigate({})}>
            All factories
          </Button>
        </div>
      ) : loading && !spec ? (
        <div className="fac-empty" role="status">
          Loading factory…
        </div>
      ) : !spec || !shownSpec || !readiness ? (
        <div className="fac-empty">
          <InfoIcon size={16} aria-hidden="true" />
          No factory found here.
        </div>
      ) : tab === "blueprint" && pages !== null && editedPage !== null ? (
        <FactoryPageEditor
          page={editedPage}
          stageName={spec.blueprint.stages[pages.editing ?? ""]?.displayName ?? ""}
          standard={pages.standard}
          notice={pages.notice}
          blocks={pages.blocks}
          onChange={(text) => pages.onChange(pages.editing ?? "", text)}
          onSave={() => pages.onSave(pages.editing ?? "")}
          onClose={() => pages.onEdit(null)}
        />
      ) : tab === "blueprint" ? (
        <div
          className="fac-workspace"
          data-side={sideTab}
          data-no-inspector={blueprintMode === "split" ? "true" : undefined}
          style={{ ["--fac-panel-w" as string]: `${panel.width}px` }}
        >
          {showsChanges && changes ? (
            <FactoryDiff files={changes.files} />
          ) : (
            <FactoryBlueprint
              spec={shownSpec}
              {...(stages ? { stages } : {})}
              runs={shown}
              mode={blueprintMode}
              onModeChange={setBlueprintMode}
              selectedStageId={selectedStageId}
              onSelectStage={setSelectedStageId}
              highlightedStageId={highlightedStageId}
              yamlContent={draftYaml ?? yamlContent}
              yamlDigest={yamlDigest}
              yamlLoading={!draftYaml && (yamlLoading || (yamlContent === "" && !dirty))}
              yamlReadOnly={spec.builtIn || changes !== null}
              yamlDirty={dirty && !spec.builtIn}
              onYamlDiscard={() => {
                clearDraft(draftKey)
                void loadYamlFile(true)
              }}
              onYamlChange={handleYamlChange}
              onYamlValidate={() =>
                api.validateDraft({
                  ref: activeRef,
                  baseTreeDigest: treeDigest,
                  files: [
                    { relPath: "factory.yaml", expectedDigest: yamlDigest, content: yamlContent },
                  ],
                })
              }
              onYamlSave={commitYaml}
              onYamlReload={() => loadYamlFile(true)}
              onOpenAutomations={() => setTab("automations")}
              onOpenDefinitionFile={(relPath) => {
                setTab("definition")
                void loadDefinitionFile(relPath)
              }}
            />
          )}

          {blueprintMode !== "split" ? (
            <div className="fac-insp-wrap">
              <Resizer
                side="left"
                width={panel.width}
                min={panel.min}
                max={panel.max}
                label="Config width"
                onResize={panel.setWidth}
                onReset={panel.reset}
              />
              <FactorySide
                tab={sideTab}
                {...(draftApi && !spec.builtIn
                  ? { onTab: (next) => onPanel({ factory: panelKey, tab: next }) }
                  : {})}
                status={configStatus}
                agent={
                  <FactoryAgentPanel
                    factoryRef={activeRef}
                    factoryName={spec.name}
                    relDir={spec.relDir ?? ""}
                    run={agentRun}
                    stage={selectedStage}
                    onClearStage={() => setSelectedStageId(null)}
                    settings={agents}
                    onBegin={beginDraft}
                  />
                }
              >
                <FactoryInspector
                  scope={scope}
                  spec={shownSpec}
                  locked={changes !== null}
                  readiness={readiness}
                  runs={shown}
                  components={components}
                  grants={grants}
                  grantsEpoch={grantsEpoch}
                  componentsApi={api.components}
                  selectedStageId={selectedStageId}
                  onSelectStage={setSelectedStageId}
                  onPreviewStage={setPreviewStage}
                  onOpenAllRuns={(stageId) => {
                    setRunsStageId(stageId ?? null)
                    setTab("runs")
                  }}
                  onOpenDefinitionFile={(relPath) => {
                    setTab("definition")
                    void loadDefinitionFile(relPath)
                  }}
                  onNewComponent={() => setComponent(true)}
                  onAsk={() => askAgent()}
                  onParamChange={handleParamChange}
                  paramValues={paramValues}
                  {...(changes ? {} : { onMemoryPolicyChange: handleMemoryPolicyChange })}
                  hasUnsavedDraft={dirty && !spec.builtIn && blueprintMode === "visual"}
                  onSaveDraft={handleSaveActiveDraft}
                  onEjectOrCopy={async (mode) => openCopy(mode)}
                  standardConfig={standardConfig}
                  {...(preview ? { preview } : {})}
                  onGrantsUpdated={(nextEpoch, grant) => {
                    setGrantsEpoch(nextEpoch)
                    if (grant) {
                      setGrants((prev) => [...prev, grant])
                      setComponents((prev) =>
                        prev.map((c) =>
                          c.ref === grant.id && c.digest === grant.digest
                            ? { ...c, trust: "allowed" }
                            : c,
                        ),
                      )
                    }
                  }}
                />
              </FactorySide>
            </div>
          ) : null}
        </div>
      ) : tab === "runs" ? (
        <FactoryRunsTab
          spec={spec}
          runs={shown}
          stageId={runsStageId}
          onStage={setRunsStageId}
          {...(onOpenTask ? { onOpenTask } : {})}
        />
      ) : tab === "automations" ? (
        <FactoryAutomationsTab
          spec={spec}
          definitionDigest={treeDigest}
          automations={automations}
          repositoryChosen={Boolean(activeRef.projectId)}
          onToggleEnabled={async (automationId, enabled, digest) => {
            const updated = await api.setAutomationEnabled(activeRef, automationId, enabled, digest)
            setAutomations((prev) =>
              prev.some((a) => a.automationId === automationId)
                ? prev.map((a) => (a.automationId === automationId ? updated : a))
                : [...prev, updated],
            )
          }}
          onTestTrigger={(automationId) => api.testTrigger(activeRef, automationId)}
          onHighlightStage={setHighlightedStageId}
          onOpenDefinitionFile={(relPath) => {
            setTab("definition")
            void loadDefinitionFile(relPath)
          }}
          onOpenRefine={() => askAgent()}
        />
      ) : (
        <FactoryDefinitionTab
          scope={scope}
          spec={spec}
          files={defFiles}
          selectedFile={selectedDefFile}
          fileContent={defFileContent}
          fileLoading={defFileLoading}
          components={components}
          componentsApi={api.components}
          renderComponent={renderComponent}
          onSelectFile={loadDefinitionFile}
          onRevealInBlueprint={(stageId) => {
            setTab("blueprint")
            setSelectedStageId(stageId)
          }}
          onCopyOrEject={async (mode) => openCopy(mode)}
          onNewComponent={() => setComponent(true)}
          onAsk={() => askAgent()}
        />
      )}

      {previewStage ? (
        <FactoryStagePreviewModal
          stage={previewStage}
          {...(spec ? { spec } : {})}
          onClose={() => setPreviewStage(null)}
        />
      ) : null}

      {component ? (
        <FactoryAuthorDrawer scope={scope} api={api} onClose={() => setComponent(false)} />
      ) : null}
    </main>
  )
  return <FactoryPagesContext.Provider value={pages}>{studio}</FactoryPagesContext.Provider>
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
