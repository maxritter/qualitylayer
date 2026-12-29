// The open factory with all the Studio knows of it: what was read, what is edited, the agent's draft and
// what of it is on the page. Each part has a hook of its own; this ties them to one factory.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { personalDir } from "../../../core/factory/personal-dir.ts"
import {
  type ComponentScope,
  type FactoryRef,
  type FactorySpec,
  STANDARD_FACTORY_ID,
} from "../../../factory-contracts.ts"
import { drawnStages } from "../draft-marks.ts"
import type { CopyRequest } from "../FactoryCopyDialog.tsx"
import { draftsVersion, subscribeDrafts } from "../factory-drafts.ts"
import { errorWords } from "../factory-format.ts"
import { editedSpec } from "../factory-yaml-read.ts"
import { shownRuns } from "../run-status.ts"
import { useFactoryPages } from "../use-factory-pages.tsx"
import { keepValid, validSpec } from "./last-valid.ts"
import { type PanelSide, panelKey, type StudioProps } from "./studio-props.ts"
import {
  type AgentSession,
  useAgentSession,
  useAgentTalk,
  useDraftSettling,
} from "./use-agent-draft.ts"
import { useDefinitionFile } from "./use-definition-file.ts"
import {
  type FactoryDetail,
  type FactorySource,
  useFactoryDetail,
  useFactoryRuns,
} from "./use-factory-detail.ts"
import { useFactoryList } from "./use-factory-list.ts"
import { useFactoryYaml, useYamlEdits } from "./use-factory-yaml.ts"
import { useStudioView } from "./use-studio-view.ts"

/** Which factory of which repository is open, and the list it stands in. */
function useOpenFactory(props: StudioProps, onFailed: (cause: unknown) => void) {
  const { api, nav, projects } = props
  const projectId = nav.project ?? ""
  const project = projects.find((p) => p.id === projectId)
  const requestedCheckout = project?.checkoutId ?? props.checkoutId
  const list = useFactoryList({
    api,
    projectId,
    requestedCheckout,
    routedFactoryId: nav.factoryId,
    onFailed,
  })
  const { activeFactoryId, checkoutId, builtinId } = list
  const { navigate, projectGuessed = false } = props
  // biome-ignore lint/correctness/useExhaustiveDependencies: the address is put right once a name
  useEffect(() => {
    if (!builtinId) return
    const { project: named, ...rest } = nav
    const project = named && !projectGuessed ? { project: named } : {}
    navigate({ ...rest, ...project, factoryId: builtinId }, true)
  }, [builtinId])
  const activeRef: FactoryRef = useMemo(
    () => ({ projectId, checkoutId, factoryId: activeFactoryId }),
    [activeFactoryId, projectId, checkoutId],
  )
  const personal = personalDir(list.factories.find(({ id }) => id === activeFactoryId)?.relDir)
  const scope: ComponentScope = useMemo(
    () => ({ projectId, checkoutId, ...(personal ? { personal } : {}) }),
    [projectId, checkoutId, personal],
  )
  return { ...list, projectId, project, requestedCheckout, activeRef, scope }
}

/** The definition the repository has; the last one that could be read while it has a mistake. */
function useSavedSpec({ spec }: FactoryDetail, factory: string): FactorySpec | null {
  useEffect(() => {
    if (spec) keepValid(factory, spec)
  }, [spec, factory])
  return useMemo(() => spec && validSpec(factory, spec), [spec, factory])
}

/** The definition as the page draws it: the agent's draft of it, or the person's own unsaved edits. */
function useDrawnFactory(spec: FactorySpec | null, session: AgentSession, unsaved?: string) {
  const { draft } = session
  const edited = useMemo(() => {
    if (!spec) return null
    return unsaved === undefined || spec.builtIn ? spec : editedSpec(spec, unsaved)
  }, [spec, unsaved])
  return {
    /** The agent's draft, while it changes something. */
    changes: draft && draft.files.length > 0 ? draft : null,
    savedSpec: spec,
    shownSpec: session.spec ?? edited,
    stages:
      spec && draft && session.spec ? drawnStages(spec, session.spec, draft.files) : undefined,
    draftYaml: draft?.files.find((file) => file.relPath === "factory.yaml")?.after,
  }
}

/** What the panel shows: the side the person chose, and the agent's while one works here. */
function sideOf(chosen: PanelSide | null, { run, live }: AgentSession): PanelSide {
  if (!run) return chosen === "ask" ? "ask" : "settings"
  if (chosen === "settings") return chosen
  return chosen === "agent" || live ? "agent" : "settings"
}

export function useStudio(props: StudioProps) {
  const { api, draftApi = null, onPanel } = props
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [agentStarts, setAgentStarts] = useState(false)
  const listFailed = useCallback((cause: unknown) => {
    setError(errorWords(cause, "Could not list factories."))
    setLoading(false)
  }, [])
  const open = useOpenFactory(props, listFailed)
  const { activeRef, scope, activeFactoryId, projectId, ready } = open
  const source: FactorySource = { api, activeRef, ready, setError }

  const detail = useFactoryDetail(source, setLoading)
  const { spec, refresh } = detail
  const runs = useFactoryRuns(source, props.runsRevision)
  const view = useStudioView(props, activeFactoryId)
  const definition = useDefinitionFile(source)
  const yaml = useFactoryYaml(source, definition)
  useSyncExternalStore(subscribeDrafts, draftsVersion, draftsVersion)
  const edits = useYamlEdits(source, yaml, detail)

  // Every change of the mode, the tab or the draft reads the text again, not only the first need of it.
  const { load: loadYaml } = yaml
  const { dirty } = edits
  const { mode, tab } = view
  useEffect(() => {
    if (ready && (mode !== "visual" || tab === "definition" || dirty)) void loadYaml(false)
  }, [mode, dirty, ready, loadYaml, tab])

  // A page saved after the person moved on reads the factory that is open by then.
  const refreshOpen = useRef(() => {})
  refreshOpen.current = () => void refresh(activeRef)
  const pages = useFactoryPages({
    api,
    activeRef,
    scope,
    spec,
    treeDigest: detail.treeDigest,
    components: detail.components,
    onSaved: () => refreshOpen.current(),
    onError: setError,
  })

  const session = useAgentSession(draftApi, activeRef)
  const factory = panelKey(projectId, activeFactoryId)
  const drawn = useDrawnFactory(useSavedSpec(detail, factory), session, edits.draft?.content)
  const side = sideOf(props.panel?.factory === factory ? props.panel.side : null, session)
  const showPanel = (next: PanelSide) => onPanel({ factory, side: next })
  /** Puts the agent beside the drawing, or the field to ask one. */
  const openAgent = () => {
    showPanel(session.run ? "agent" : "ask")
    if (view.mode === "split") view.setMode("visual")
    view.showBlueprint()
  }
  const readText = useCallback(
    async (relPath: string) => (await api.readFile(activeRef, relPath)).content,
    [api, activeRef],
  )
  const tell = useAgentTalk({ activeRef, session, openAgent, setError })
  const settling = useDraftSettling({
    draftApi,
    activeRef,
    session,
    tell,
    onSaved: () => Promise.all([refresh(activeRef), loadYaml()]),
    setError,
  })

  return {
    ...open,
    ...drawn,
    source,
    api,
    error: error ?? session.problem,
    // Nothing of it is read yet, and nothing went wrong either.
    loading: loading || (!spec && !error && !open.notFoundId),
    detail,
    runs: shownRuns(runs, props.standings),
    view,
    definition,
    yaml,
    edits,
    pages,
    session,
    /** An agent is being started here: the unsaved text is on its way to it. */
    agentStarts,
    setAgentStarts,
    settling,
    tell,
    side,
    showPanel,
    readText,
    isStandard: activeFactoryId === STANDARD_FACTORY_ID,
    refresh: () => refresh(activeRef),
    openDefinitionFile: (relPath: string) => {
      view.setTab("definition")
      void definition.open(relPath)
    },
    openCopy: (mode: CopyRequest["mode"]) => {
      if (spec) props.onCopy(copyRequest(spec, mode, activeRef))
    },
    askAgent: openAgent,
  }
}

function copyRequest(
  spec: NonNullable<FactoryDetail["spec"]>,
  mode: CopyRequest["mode"],
  { projectId, factoryId }: FactoryRef,
): CopyRequest {
  return {
    mode,
    factoryId,
    factoryName: spec.name,
    ...(spec.builtIn || personalDir(spec.relDir) ? {} : { sourceProjectId: projectId }),
    ...(spec.extendsRef ? { extendsRef: spec.extendsRef } : {}),
  }
}

export type Studio = ReturnType<typeof useStudio>
