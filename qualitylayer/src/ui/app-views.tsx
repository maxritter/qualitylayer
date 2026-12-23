import { Columns3Icon } from "lucide-react"
import { type ComponentProps, lazy, Suspense, useEffect, useLayoutEffect, useState } from "react"
import { AGENT_NAMES, isNativeAgent } from "../core/agents/ids.ts"
import { artifactDefault } from "../core/artifact/recipient.ts"
import type { DefaultsAgent } from "../core/config-values.ts"
import type { ProjectLooks } from "../core/project-look.ts"
import type { AnsweredQuestion } from "../core/task/question.ts"
import { STANDARD_FACTORY_ID } from "../factory-contracts.ts"
import type { ContextDraftTarget } from "./agent-window/conversation/context-draft.ts"
import type { useTerminalLayout } from "./agent-window/layout.tsx"
import type { TaskAgentControls } from "./agent-window/task-controls.ts"
import type {
  Api,
  Config,
  HomeQuestion,
  Identity,
  Licence,
  Project,
  SubagentModels,
  TaskDetail,
  TaskSummary,
} from "./api.ts"
import { componentApi } from "./api-components.ts"
import { factoryApi, factoryDraftApi, standardDefaultsApi } from "./api-factories.ts"
import type { FactoryStart } from "./app-workspace.ts"
import type { ArtifactFeedbackAddress, ArtifactFeedbackApi } from "./artifact/feedback-api.ts"
import { ArtifactRoute } from "./artifacts/ArtifactRoute.tsx"
import { ArtifactsPage } from "./artifacts/ArtifactsPage.tsx"
import type { useArtifactsOverview } from "./artifacts/useArtifacts.ts"
import { BoardPage } from "./board/BoardPage.tsx"
import type { ClipboardText } from "./clipboard.ts"
import { renderPreview } from "./components-protocol/index.ts"
import { FirstRunHome } from "./FirstRunHome.tsx"
import { Home } from "./Home.tsx"
import { RestoredRouteContext, type Route } from "./hooks.ts"
import type { BuildLaunchSelection } from "./ImplementStart.tsx"
import { HomeLoading } from "./kit/LoadingState.tsx"
import { PageBoundary } from "./kit/PageBoundary.tsx"
import { PageEmpty, PageHead } from "./kit/PageHead.tsx"
import { Logo } from "./Logo.tsx"
import type { useLicenceGate } from "./licence-gate.tsx"
import type { Need } from "./model.ts"
import { viewedFactoryStage } from "./model-tabs-factory.ts"
import type { NewTaskCard } from "./new-task-card.ts"
import { ArtifactDefaults } from "./quick-ask/agent-start.ts"

import type { StoredWidth } from "./Resizer.tsx"
import {
  type AgentLaunchValue,
  availableLaunchAgents,
  preferredLaunchAgent,
} from "./run/AgentLaunchFields.tsx"
import type { AgentTabMode } from "./run/AgentTabMenu.tsx"
import type { RunWindow, useOptionalRuns } from "./run-context.tsx"
import { runStandings } from "./run-standing.ts"

import type { SetupPageApi } from "./Setup.tsx"
import { NeedsYouBeacon } from "./shell/NeedsYouBeacon.tsx"
import { TaskListToggle } from "./shell/TaskListToggle.tsx"
import { type NewKind, NewMenu } from "./sidebar/NewMenu.tsx"
import { projectFacts } from "./sidebar/project-model.ts"
import { StartContext } from "./start-context.ts"
import { TaskLoading } from "./TaskLoading.tsx"
import { TaskView, TOP_BAR_TOOLS } from "./TaskView.tsx"
import { pausedTour } from "./tour/session.ts"
import type { Updates } from "./Updates.tsx"

function ArtifactAgentBinding({
  address,
  title,
  onAddress,
}: {
  address: ArtifactFeedbackAddress
  title: string
  onAddress: (address: ArtifactFeedbackAddress, title: string) => void
}) {
  const { scope, id, file } = address
  useLayoutEffect(() => {
    onAddress({ scope, id, file }, title)
  }, [scope, id, file, title, onAddress])
  return null
}

export function AppTopChrome({
  showTopBar,
  productionApi,
  route,
  openTask,
  compact,
  navToggle,
  onOpenNav,
  newTask,
  openNewTask,
}: {
  showTopBar: boolean
  productionApi: boolean
  route: Route
  openTask: TaskDetail | null
  compact: boolean
  navToggle: React.RefObject<HTMLButtonElement | null>
  onOpenNav: () => void
  newTask: boolean
  openNewTask: (button: HTMLElement, kind?: NewKind) => void
}) {
  if (!showTopBar) return null
  return (
    <div
      className="flex h-12 flex-none items-center gap-2.5 border-b border-line bg-sidebar px-3 text-sm"
      data-testid="top-bar"
      data-interaction-task={productionApi && route.view === "task" ? "true" : undefined}
    >
      <TaskListToggle look="ghost" compact={compact} ref={navToggle} onOpen={onOpenNav} />
      <Logo className="size-[18px]" />
      <b className="min-w-0 truncate">
        {route.view === "task" && openTask !== null ? openTask.title : "QualityLayer"}
      </b>
      <span className="flex-1" />
      <NeedsYouBeacon />
      <NewMenu cardOpen={newTask} onPick={openNewTask} />
      <span id={TOP_BAR_TOOLS} className="contents" />
    </div>
  )
}

export function AppQuitFailureAlert({ runs }: { runs: ReturnType<typeof useOptionalRuns> }) {
  const failure = runs?.support?.appQuitFailure
  if (!failure) return null
  return (
    <div role="alert" className="q-run-error px-4 py-3 border-b border-line">
      <b>Some agents could not be stopped when the App quit.</b>
      <ul>
        {failure.failures.map((item) => (
          <li key={item.run}>{item.message}</li>
        ))}
      </ul>
      <span>Open the agent's window to check it.</span>
    </div>
  )
}

export type AppRoutesProps = {
  api: Api
  productionApi: boolean
  setup: SetupPageApi
  route: Route
  go: (route: Route, replace?: boolean) => void
  restored: boolean
  firstRun: boolean
  firstRead: boolean
  theme: "light" | "dark"
  config: Config | null
  identity: Identity | null
  licence: Licence | null
  licenceGate: ReturnType<typeof useLicenceGate>
  subagents: SubagentModels[] | null
  allProjects: Project[]
  allTasks: TaskSummary[]
  looks: ProjectLooks
  homeQuestions: HomeQuestion[]
  reloadHomeQuestions: () => void
  reloadTasks: () => void
  project: string
  agent: string
  need: Need
  setNeed: (need: Need) => void
  newTask: boolean
  /** The New task card's shared half, for the card open on Home. */
  newTaskCard: NewTaskCard | null
  newTaskDraft: string
  newTaskTargetName: string | undefined
  openNewTask: (button: HTMLElement, kind?: NewKind) => void
  openNewTaskOn: (projectId: string, request: string, button: HTMLElement) => void
  openNewTaskWith: (factory: FactoryStart, button: HTMLElement) => void
  setNewTaskAgent: (agent: DefaultsAgent | null) => void
  discardUnfinished: () => void
  onTour: (at: number) => void
  persistSetting: (patch: unknown) => Promise<string | null>
  saveSetting: (patch: unknown) => Promise<string | null>
  changeConfig: (patch: unknown) => Promise<void>
  onCopy: (text: ClipboardText, note: string) => Promise<boolean>
  updates: Updates
  artifactsOverview: ReturnType<typeof useArtifactsOverview>
  artifactsVersion: number
  artifactFeedback: ArtifactFeedbackApi | undefined
  artifactRun: RunWindow | null
  bindArtifact: (address: ArtifactFeedbackAddress, title: string) => void
  width: number
  compact: boolean
  listToggle: boolean
  setNavOpen: () => void
  railOpen: boolean
  railToggle: (open: boolean) => void
  railFit: StoredWidth
  railWidthFallback: number
  resizing: boolean
  setResizing: (v: boolean) => void
  fullScreen: boolean
  askFullScreen: (on: boolean) => void
  artifactMenu: { compact: boolean; onOpen: () => void } | null
  openTask: TaskDetail | null
  openTaskError: Error | null
  reloadOpenTask: () => void
  opening: TaskSummary | undefined
  runs: ReturnType<typeof useOptionalRuns>
  terminalLayout: ReturnType<typeof useTerminalLayout>
  draftTarget: ContextDraftTarget | undefined
  plainTerminal: { live: boolean; open: () => void }
  workspaceMode: AgentTabMode
  chatArchive: { task: string; request: number } | null
  consumeChatArchive: (request: number) => void
  planControls: { task: string | null; controls: TaskAgentControls | undefined } | undefined
  streamedTaskFiles: number
  streamedTaskSlow: number
  streamedArtifacts: number
  reloadTask: () => void
  previewAnswer: (id: string, answer: AnsweredQuestion | null) => void
  showVisibleTask: (task: TaskDetail) => void
  rememberTaskLaunch: (id: string, choice: AgentLaunchValue) => void
  openCommandBox: () => void
}

function AppTaskSection({ p }: { p: AppRoutesProps }) {
  if (p.route.view !== "task") return null
  if (p.openTask === null || p.openTask.id !== p.route.id) {
    return (
      <TaskLoading
        title={p.opening?.title}
        project={
          p.opening
            ? projectFacts({ id: p.opening.project, name: p.opening.projectName }, p.looks)
            : undefined
        }
        view={p.route.doc}
        menu={p.opening && p.listToggle && !p.compact ? { onOpen: p.setNavOpen } : null}
        error={p.openTaskError}
        onRetry={p.reloadOpenTask}
        onHome={() => p.go({ view: "home" })}
        onSearch={p.openCommandBox}
        railWidth={
          p.railOpen && !p.compact ? (p.terminalLayout?.width ?? p.railWidthFallback) : undefined
        }
      />
    )
  }
  const route = p.route
  return (
    <StartContext.Provider
      value={{
        task: p.openTask,
        config: p.config,
        installed: p.subagents?.filter((entry) => entry.runnable).map((entry) => entry.agent),
        launchAgents: p.subagents ?? undefined,
        runSupport: p.runs?.support,
        saveConfig: p.changeConfig,
        openSettings: (agent) =>
          p.go({ view: "settings", tab: "models", ...(agent ? { modelAgent: agent } : {}) }),
        recordStart: async (id, choice) => {
          await p.api.start(id, choice)
        },
      }}
    >
      <PageBoundary kind="task" title="This task could not be shown" page={p.openTask.id}>
        <TaskView
          contextTarget={p.draftTarget}
          task={p.openTask}
          plainTerminal={p.plainTerminal}
          plainTerminalShown={p.workspaceMode === "shell"}
          archiveRequest={p.chatArchive?.task === p.openTask.id ? p.chatArchive.request : undefined}
          onArchiveRequested={p.consumeChatArchive}
          planControls={p.planControls?.task === route.id ? p.planControls.controls : undefined}
          doc={route.doc}
          at={route.at}
          focusSurface={route.focus}
          viewedStageId={viewedFactoryStage(p.openTask, route)}
          viewedAttemptId={route.attemptId}
          version={p.streamedTaskFiles}
          activity={p.streamedTaskSlow}
          artifacts={p.streamedArtifacts}
          theme={p.theme}
          api={p.api}
          go={p.go}
          reload={p.reloadTask}
          onQuestionAnswer={p.previewAnswer}
          onVisibleTask={p.showVisibleTask}
          onCopy={p.onCopy}
          onBuildLaunch={(selection: BuildLaunchSelection) =>
            p.rememberTaskLaunch(route.id, {
              agent: selection.agent,
              model: selection.model,
              effort: selection.effort,
              runWhere: selection.runWhere,
            })
          }
          onArtifactContext={p.bindArtifact}
          railOpen={p.railOpen}
          onRail={p.railToggle}
          railSize={p.railFit}
          resizing={p.resizing}
          onResizing={p.setResizing}
          fullScreen={p.fullScreen}
          onFullScreen={p.askFullScreen}
          menu={p.artifactMenu}
        />
      </PageBoundary>
    </StartContext.Provider>
  )
}

function AppPrimaryRoute({ p }: { p: AppRoutesProps }) {
  if (p.route.view === "home" && p.licenceGate.card !== null) return p.licenceGate.card
  if (p.firstRun) {
    return (
      <FirstRunHome
        api={p.api}
        draft={p.newTaskDraft || undefined}
        name={p.config?.profile.name ?? ""}
        onStart={(request, agent, button) => {
          p.openNewTaskOn("", request, button)
          p.setNewTaskAgent(agent)
        }}
        onSetup={() => p.go({ view: "setup" })}
        installed={p.subagents}
        paused={pausedTour()}
        onTour={p.onTour}
        card={p.newTaskCard}
        cardOpen={p.newTask}
        onFull={(button) => p.openNewTask(button)}
      />
    )
  }
  if (p.route.view === "board") {
    return p.route.project || p.allProjects.length ? (
      <BoardPage
        project={p.route.project}
        projects={p.allProjects}
        card={p.route.card}
        productOnly={p.route.productOnly}
        inbox={p.route.inbox}
        all={p.route.all}
        go={p.go}
      />
    ) : (
      <main className="bb-page" aria-label="Board">
        <PageHead title="Board" />
        <PageEmpty
          icon={Columns3Icon}
          title="No projects yet"
          text="Add a project in the sidebar to collect ideas and start planning."
        />
      </main>
    )
  }
  if (p.route.view === "product") {
    return (
      <Suspense fallback={<p role="status">Loading products…</p>}>
        <ProductRoute
          projects={p.allProjects}
          routeProject={p.route.project}
          routeTab={p.route.tab}
          routeRecord={p.route.record}
          go={p.go}
          compact={p.width <= 820}
          railWidth={p.railFit.width}
          productAgent={({ projectId, file, title }) => (
            <ArtifactAgentBinding
              key={`project:${projectId}:${file}`}
              address={{ scope: "project", id: projectId, file }}
              title={title}
              onAddress={p.bindArtifact}
            />
          )}
        />
      </Suspense>
    )
  }
  if (p.route.view === "artifacts") {
    return (
      <ArtifactsPage
        api={p.api}
        config={p.config ?? undefined}
        installed={p.subagents}
        contextApi={p.artifactFeedback}
        overview={p.artifactsOverview}
        projects={p.allProjects}
        tasks={p.allTasks}
        looks={p.looks}
        go={p.go}
      />
    )
  }
  if (p.route.view === "factories") {
    const route = p.route
    // Built-in blueprints and the directory need no repository; a repository factory does. Only a
    // repository factory reached without one falls back to the selected or first project.
    const needsProject =
      route.factoryId !== undefined && !route.factoryId.startsWith("ql/") && !route.project
    const projectId =
      route.project ?? (needsProject ? p.project || p.allProjects[0]?.id : undefined) ?? ""
    const factoryDefaults = p.config?.defaultFactory
    const page: Omit<FactoryPageProps, "api"> = {
      runsRevision: JSON.stringify(
        p.allTasks
          .filter((task) => task.runId && task.factoryId === route.factoryId)
          .map((task) => [
            task.runId,
            task.stage,
            task.action,
            task.iterations,
            task.gate?.decision,
          ]),
      ),
      standings: runStandings(p.allTasks, p.runs?.runs ?? []),
      projectId,
      ...(route.factoryId !== undefined ? { initialFactoryId: route.factoryId } : {}),
      ...(route.tab ? { tab: route.tab } : {}),
      ...(route.scope ? { scope: route.scope } : {}),
      showDirectory: true,
      projects: p.allProjects.map((item) => ({
        id: item.id,
        name: item.name,
        ...(item.paths[0] ? { checkoutId: item.paths[0] } : {}),
      })),
      defaultFor: (id) =>
        factoryDefaults?.projects?.[id] ?? factoryDefaults?.default ?? STANDARD_FACTORY_ID,
      renderComponent: (section) => renderPreview(section, { theme: p.theme }),
      onNavigate: (next, replace) => p.go({ view: "factories", ...next }, replace),
      onOpenTask: (id) => p.go({ view: "task", id, doc: null }),
      onNewTask: p.openNewTaskWith,
      agents: { config: p.config ?? null, installed: p.subagents ?? null },
    }
    return (
      <Suspense fallback={<p role="status">Loading factories…</p>}>
        {p.productionApi ? (
          <FactoryPage
            {...page}
            api={factoryApi}
            defaultsApi={standardDefaultsApi}
            draftApi={factoryDraftApi}
          />
        ) : (
          <DemoFactoryPage {...page} />
        )}
      </Suspense>
    )
  }
  if (p.route.view === "artifact") {
    const preferred = artifactDefault(
      p.config,
      preferredLaunchAgent(p.subagents),
      availableLaunchAgents(p.subagents),
    )
    // The agent working on the artifact, else the one its panel starts: the chip and the quick field
    // name the same agent.
    const artifactAgent = p.artifactRun?.agent ?? (preferred === "other" ? null : preferred)
    return (
      <RestoredRouteContext.Provider value={p.restored}>
        <ArtifactDefaults.Provider value={p.config ?? null}>
          <ArtifactRoute
            api={p.api}
            route={p.route}
            overview={p.artifactsOverview}
            projects={p.allProjects}
            tasks={p.allTasks}
            looks={p.looks}
            version={p.artifactsVersion}
            go={p.go}
            width={p.width}
            compact={p.width <= 820}
            railSize={p.railFit}
            resizing={p.resizing}
            onResizing={p.setResizing}
            fullScreen={p.fullScreen}
            onFullScreen={p.askFullScreen}
            menu={p.artifactMenu}
            artifactAgentName={
              isNativeAgent(artifactAgent) ? AGENT_NAMES[artifactAgent] : undefined
            }
            artifactAgentId={artifactAgent}
            artifactAgentRunning={
              p.artifactRun !== null &&
              ["starting", "running", "stopping"].includes(p.artifactRun.status)
            }
            artifactAgent={({ address, title }) => (
              <ArtifactAgentBinding
                key={`${address.scope}:${address.id}:${address.file}`}
                address={address}
                title={title}
                onAddress={p.bindArtifact}
              />
            )}
          />
        </ArtifactDefaults.Provider>
      </RestoredRouteContext.Provider>
    )
  }
  if (p.route.view === "home") {
    return p.firstRead ? (
      <HomeLoading />
    ) : (
      <>
        {p.productionApi ? <FactoriesIntroOnce go={p.go} /> : null}
        <Home
          api={p.api}
          tasks={p.allTasks}
          homeQuestions={p.homeQuestions}
          onReloadQuestions={p.reloadHomeQuestions}
          project={p.project}
          agent={p.agent}
          need={p.need}
          onNeed={p.setNeed}
          go={p.go}
          onNewTask={(button) => p.openNewTask(button)}
          unfinished={
            !p.newTask && p.newTaskDraft.trim()
              ? { request: p.newTaskDraft, project: p.newTaskTargetName }
              : null
          }
          onContinueUnfinished={(button) => p.openNewTask(button)}
          onDiscardUnfinished={p.discardUnfinished}
          card={p.newTaskCard}
          cardOpen={p.newTask}
          onCopy={p.onCopy}
          reload={p.reloadTasks}
        />
      </>
    )
  }
  return null
}

const FactoriesIntro = lazy(async () => ({
  default: (await import("./factory/FactoriesIntro.tsx")).FactoriesIntro,
}))

/** Tells someone who comes from a version before 16 about factories, once, when they are on Home. */
function FactoriesIntroOnce({ go }: { go: AppRoutesProps["go"] }) {
  const [due, setDue] = useState(false)
  useEffect(() => {
    let live = true
    factoryApi
      .migrationStatus()
      .then((state) => {
        if (live) setDue(state.status === "already-migrated" && !state.bannerDismissed)
      })
      .catch(() => {
        // Not known: nothing is shown.
      })
    return () => {
      live = false
    }
  }, [])
  if (!due) return null
  return (
    <Suspense fallback={null}>
      <FactoriesIntro
        onSeen={() => void factoryApi.dismissMigrationBanner().catch(() => {})}
        onLook={() => go({ view: "factories" })}
      />
    </Suspense>
  )
}

// Keep the Product library, Factory Studio and Settings out of the initial workflow download.
const ProductRoute = lazy(async () => ({
  default: (await import("./product/ProductPage.tsx")).ProductRoute,
}))
const FactoryPage = lazy(async () => ({
  default: (await import("./factory/FactoryPage.tsx")).FactoryPage,
}))
const Settings = lazy(async () => ({ default: (await import("./Settings.tsx")).Settings }))
type FactoryPageProps = ComponentProps<typeof import("./factory/FactoryPage.tsx").FactoryPage>
type SettingsProps = ComponentProps<typeof import("./Settings.tsx").Settings>
// The demo's factory data loads with the page that shows it, never in the App's first download.
const demoFactoryApi = async () => (await import("./demo/factory-api.ts")).demoFactoryApi
const DemoFactoryPage = lazy(async () => {
  const [{ FactoryPage: Page }, demo, { demoFactoryDraftApi }] = await Promise.all([
    import("./factory/FactoryPage.tsx"),
    import("./demo/factory-api.ts"),
    import("./demo/factory-draft.ts"),
  ])
  // Standard's Config saves into the demo session's in-memory defaults.
  return {
    default: (props: Omit<FactoryPageProps, "api">) => (
      <Page
        {...props}
        api={demo.demoFactoryApi}
        defaultsApi={demo.demoStandardDefaultsApi}
        draftApi={demoFactoryDraftApi}
      />
    ),
  }
})
const DemoSettings = lazy(async () => {
  const [{ Settings: Page }, api] = await Promise.all([import("./Settings.tsx"), demoFactoryApi()])
  return {
    default: (props: Omit<SettingsProps, "factoryApi" | "componentApi">) => (
      <Page {...props} factoryApi={api} componentApi={api.components} />
    ),
  }
})

export function AppMainRoutes({ p }: { p: AppRoutesProps }) {
  const shut = p.licenceGate.shut && p.route.view !== "settings"
  const trustScopes = p.allProjects.flatMap((item) => {
    // A project record without checkouts (an older server, a bare fixture) still gets one scope.
    const paths = item.paths?.length ? item.paths : [""]
    return paths.map((checkoutPath, idx) => ({
      projectId: item.id,
      checkoutId: checkoutPath || item.id,
      label: paths.length > 1 ? `${item.name} (${idx + 1})` : item.name,
      checkoutPath,
    }))
  })
  const settings: Omit<SettingsProps, "factoryApi" | "componentApi"> | null =
    p.route.view === "settings" && p.config !== null
      ? {
          config: p.config,
          identity: p.identity,
          licence: p.licence,
          onLicenceKey: p.licenceGate.activate,
          tab: p.route.tab,
          initialModelsAgent: p.route.modelAgent,
          initialMemoryLesson: p.route.memoryLesson,
          initialMemoryProject: p.route.memoryProject
            ? {
                id: p.route.memoryProject,
                name:
                  p.allProjects.find(
                    (item) =>
                      item.id === (p.route.view === "settings" ? p.route.memoryProject : undefined),
                  )?.name ?? p.route.memoryProject,
              }
            : undefined,
          onChange: p.saveSetting,
          subagents: p.subagents,
          api: p.api,
          trustScopes,
          ...(p.route.project
            ? {
                trustScope: {
                  projectId: p.route.project,
                  ...(p.route.checkout ? { checkoutId: p.route.checkout } : {}),
                },
              }
            : {}),
          updates: p.updates,
          onCopy: p.onCopy,
        }
      : null
  return (
    <>
      {shut ? null : <AppPrimaryRoute p={p} />}
      {settings ? (
        <Suspense fallback={<p role="status">Loading settings…</p>}>
          {p.productionApi ? (
            <Settings {...settings} factoryApi={factoryApi} componentApi={componentApi} />
          ) : (
            <DemoSettings {...settings} />
          )}
        </Suspense>
      ) : null}
      {shut ? p.licenceGate.card : <AppTaskSection p={p} />}
    </>
  )
}
