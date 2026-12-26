// The open factory with all the Studio knows of it: what was read, what is edited, the agent's draft and
// what of it is on the page. Each part has a hook of its own; this ties them to one factory.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import {
  type ComponentScope,
  type FactoryRef,
  STANDARD_FACTORY_ID,
} from "../../../factory-contracts.ts"
import { drawnStages } from "../draft-marks.ts"
import type { CopyRequest } from "../FactoryCopyDialog.tsx"
import { draftsVersion, subscribeDrafts } from "../factory-drafts.ts"
import { errorWords } from "../factory-format.ts"
import { shownRuns } from "../run-status.ts"
import { useFactoryPages } from "../use-factory-pages.tsx"
import { panelKey, type StudioProps } from "./studio-props.ts"
import {
  type AgentSession,
  useAgentSession,
  useAgentTalk,
  useDraftSettling,
} from "./use-agent-draft.ts"
import { useConfigEdits } from "./use-config-edits.ts"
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
  const { activeFactoryId, checkoutId } = list
  const activeRef: FactoryRef = useMemo(
    () => ({ projectId, checkoutId, factoryId: activeFactoryId }),
    [activeFactoryId, projectId, checkoutId],
  )
  const scope: ComponentScope = useMemo(() => ({ projectId, checkoutId }), [projectId, checkoutId])
  return { ...list, projectId, project, requestedCheckout, activeRef, scope }
}

/** The definition as the page draws it: the agent's draft of it once there is one. */
function drawnFactory({ spec }: FactoryDetail, session: AgentSession) {
  const { draft } = session
  const changes = draft && draft.files.length > 0 ? draft : null
  return {
    /** The agent's draft, while it changes something. */
    changes,
    shownSpec: session.spec ?? spec,
    stages:
      spec && draft && session.spec ? drawnStages(spec, session.spec, draft.files) : undefined,
    draftYaml: draft?.files.find((file) => file.relPath === "factory.yaml")?.after,
  }
}

export function useStudio(props: StudioProps) {
  const { api, draftApi = null, onPanel } = props
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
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
  const edits = useYamlEdits(source, yaml, definition, detail)
  const config = useConfigEdits(detail, edits, setError)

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
  const showPanel = (tab: "config" | "agent") =>
    onPanel({ factory: panelKey(projectId, activeFactoryId), tab })
  const openAgent = () => {
    showPanel("agent")
    view.showBlueprint()
  }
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
    ...drawnFactory(detail, session),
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
    config,
    pages,
    session,
    settling,
    tell,
    showPanel,
    isStandard: activeFactoryId === STANDARD_FACTORY_ID,
    refresh: () => refresh(activeRef),
    openDefinitionFile: (relPath: string) => {
      view.setTab("definition")
      void definition.open(relPath)
    },
    openCopy: (mode: CopyRequest["mode"]) => {
      if (spec) props.onCopy(copyRequest(spec, mode, activeRef))
    },
    /** Puts the agent beside the drawing; a built-in factory is copied to a repository first. */
    askAgent: () => {
      if (spec?.builtIn) {
        props.onAskAbout(activeFactoryId, {})
        return
      }
      if (view.mode === "split") view.setMode("visual")
      openAgent()
    },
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
    ...(spec.builtIn ? {} : { sourceProjectId: projectId }),
    ...(spec.extendsRef ? { extendsRef: spec.extendsRef } : {}),
  }
}

export type Studio = ReturnType<typeof useStudio>
