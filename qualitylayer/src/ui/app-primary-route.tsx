// The page in the middle of the shell for every address but a task's and Settings.

import { Columns3Icon } from "lucide-react"
import { type ReactElement, Suspense } from "react"
import { ArtifactAgentBinding } from "./ArtifactAgentBinding.tsx"
import { ArtifactPageRoute } from "./app-artifact-route.tsx"
import { FactoriesRoute } from "./app-factories-route.tsx"
import { ProductRoute } from "./app-lazy-pages.tsx"
import type { AppRoutesProps } from "./app-route-props.ts"
import { ArtifactsPage } from "./artifacts/ArtifactsPage.tsx"
import { BoardPage } from "./board/BoardPage.tsx"
import { FactoriesIntroOnce } from "./FactoriesIntroOnce.tsx"
import { FirstRunHome } from "./FirstRunHome.tsx"
import { Home } from "./Home.tsx"
import type { Route } from "./hooks.ts"
import { HomeLoading } from "./kit/LoadingState.tsx"
import { PageEmpty, PageHead } from "./kit/PageHead.tsx"
import { pausedTour } from "./tour/session.ts"

type RouteOf<View extends Route["view"]> = Extract<Route, { view: View }>
type RoutePage<View extends Route["view"]> = (props: {
  p: AppRoutesProps
  route: RouteOf<View>
}) => ReactElement | null

function FirstRunRoute({ p }: { p: AppRoutesProps }) {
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

const BoardRoute: RoutePage<"board"> = ({ p, route }) =>
  route.project || p.allProjects.length ? (
    <BoardPage
      project={route.project}
      projects={p.allProjects}
      card={route.card}
      productOnly={route.productOnly}
      inbox={route.inbox}
      all={route.all}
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

const ProductLibraryRoute: RoutePage<"product"> = ({ p, route }) => {
  return (
    <Suspense fallback={<p role="status">Loading products…</p>}>
      <ProductRoute
        projects={p.allProjects}
        routeProject={route.project}
        routeTab={route.tab}
        routeRecord={route.record}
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

const ArtifactsRoute: RoutePage<"artifacts"> = ({ p }) => {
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
      onLook={p.changeLook}
      onOrder={p.changeOrder}
      go={p.go}
      onOpenShared={p.openShared}
    />
  )
}

/** The request left in New task's closed card, for Home to offer again. */
const unfinishedRequest = (p: AppRoutesProps) =>
  !p.newTask && p.newTaskDraft.trim()
    ? { request: p.newTaskDraft, project: p.newTaskTargetName }
    : null

const HomeRoute: RoutePage<"home"> = ({ p }) => {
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
        unfinished={unfinishedRequest(p)}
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

const PAGES: { [View in Route["view"]]?: RoutePage<View> } = {
  board: BoardRoute,
  product: ProductLibraryRoute,
  artifacts: ArtifactsRoute,
  factories: FactoriesRoute,
  artifact: ArtifactPageRoute,
  home: HomeRoute,
}

export function AppPrimaryRoute({ p }: { p: AppRoutesProps }) {
  if (p.route.view === "home" && p.licenceGate.card !== null) return p.licenceGate.card
  if (p.firstRun) return <FirstRunRoute p={p} />
  const Page = PAGES[p.route.view] as RoutePage<Route["view"]> | undefined
  return Page ? <Page p={p} route={p.route} /> : null
}
