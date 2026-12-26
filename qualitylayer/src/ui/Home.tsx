// Home lists this person's task decisions and running agent sessions.
import { type ReactNode, useEffect, useRef, useState } from "react"
import type { MemoryOverview } from "../memory-contracts.ts"
import type { Api, HomeQuestion, TaskSummary } from "./api.ts"
import { PickUp, readyToMerge } from "./home/PickUp.tsx"
import { AllClear, UnfinishedRequest } from "./home/QuietParts.tsx"
import { useHomeCard } from "./home/use-home-card.tsx"
import { HomeHeader, NeedsYouSection, NoAgentSection, RunningSection } from "./home-parts.tsx"
import {
  buildHomeRunningEntries,
  collectHomeManagedRuns,
  isTaskAtWork,
  managedRepresentatives,
} from "./home-runs.ts"
import { Shipped, ShippedLately } from "./home-shipped.tsx"
import { type Route, useEventCount } from "./hooks.ts"
import { endedChat, type Need } from "./model.ts"
import type { NewTaskCard } from "./new-task-card.ts"
import { runAttention } from "./run-attention.ts"
import { type RunWindow, useOptionalRuns } from "./run-context.tsx"
import { runTaskId } from "./runs-api.ts"
import { QueueRow, SHOW_FIRST, SHOW_MORE } from "./shell/HomeQueue.tsx"
import { historyAt as closedAt } from "./shell/lines.ts"
import "./shell/home.css"

type Props = {
  api: Api
  tasks: TaskSummary[]
  project: string
  agent: string
  need: Need
  onNeed: (need: Need) => void
  go: (route: Route) => void
  onCopy: (text: string, note: string) => void
  reload: () => void
  now?: number
  homeQuestions?: HomeQuestion[]
  onReloadQuestions?: () => void
  /** Opens New task under the pressed button (the header's). */
  onNewTask?: (button: HTMLElement) => void
  /** What was typed into New task and left there; Continue reopens the card, Discard clears it. */
  unfinished?: { request: string; project?: string } | null
  onContinueUnfinished?: (button: HTMLElement) => void
  onDiscardUnfinished?: () => void
  /** The New task card's shared half: while nothing waits for the person, the card stands open here. */
  card?: NewTaskCard | null
  /** The full card is open over the page: it holds the request then. */
  cardOpen?: boolean
}

// The Settings tab is lazy. Focus its search field as soon as the selected project's lessons mount.
function revealLessons() {
  const observer = new MutationObserver(() => {
    const field = document.querySelector<HTMLInputElement>(
      '.q-memory input[aria-label="Search saved memories"]',
    )
    if (!field?.closest("section")?.querySelector(".q-sg-end")) return
    observer.disconnect()
    clearTimeout(timeout)
    field.focus({ preventScroll: true })
    requestAnimationFrame(() => field.closest("section")?.scrollIntoView?.({ block: "start" }))
  })
  const timeout = setTimeout(() => observer.disconnect(), 5000)
  observer.observe(document.body, { subtree: true, childList: true })
}

function useHomeMemories(memoryApi: Api["memory"], project: string): MemoryOverview | null {
  const [memories, setMemories] = useState<MemoryOverview | null>(null)
  const memoryScope = useRef({ api: memoryApi, project })
  const memoryVersion = useEventCount("memory")
  // biome-ignore lint/correctness/useExhaustiveDependencies: memoryVersion invalidates this read on a paced catalog event.
  useEffect(() => {
    let current = true
    if (memoryScope.current.api !== memoryApi || memoryScope.current.project !== project) {
      setMemories(null)
      memoryScope.current = { api: memoryApi, project }
    }
    if (memoryApi) {
      void memoryApi
        .overview(project || undefined)
        .then((value) => {
          if (current) setMemories(value)
        })
        .catch(() => {})
    }
    return () => {
      current = false
    }
  }, [memoryApi, project, memoryVersion])
  return memories
}

function buildUnfinishedRow(
  unfiltered: boolean,
  unfinished: Props["unfinished"],
  onContinue: Props["onContinueUnfinished"],
  onDiscard: Props["onDiscardUnfinished"],
) {
  const draft = unfiltered && unfinished?.request.trim() ? unfinished : null
  if (!draft || !onContinue || !onDiscard) return null
  return (
    <UnfinishedRequest
      request={draft.request.trim()}
      project={draft.project}
      onContinue={onContinue}
      onDiscard={onDiscard}
    />
  )
}

const newestClosed = (tasks: readonly TaskSummary[]): TaskSummary[] =>
  [...tasks].sort((a, b) => closedAt(b) - closedAt(a))

/** What Home lists: the decisions that wait, the work that runs, and the rest nobody works on. */
function homeWork(
  scope: { tasks: TaskSummary[]; project: string; agent: string; now: number },
  runs: readonly RunWindow[] | undefined,
) {
  const { tasks, project, agent, now } = scope
  const managed = collectHomeManagedRuns(runs, tasks, agent, project)
  const { shell: groups, items } = runAttention(scope, runs ?? [])
  const attentionIds = new Set(items.map((item) => item.own.task.id))
  const running = groups.running.filter(
    (task) => !attentionIds.has(task.id) && !endedChat(task, now),
  )
  const listedIds = new Set([...attentionIds, ...running.map((task) => task.id)])
  const extraRuns = managedRepresentatives(
    managed.filter((run) => !!runTaskId(run) && !listedIds.has(runTaskId(run) ?? "")),
  )
  // A task with a session open in the App is listed under Running by that session.
  const openRuns = new Set(extraRuns.map((run) => runTaskId(run)))
  return {
    managed,
    groups,
    items,
    running,
    extraRuns,
    runningCount: running.length + extraRuns.length,
    working: running.filter((task) => isTaskAtWork(task, managed, now)).length,
    idle: groups.idle.filter((task) => !openRuns.has(task.id)),
  }
}

/** Needs you and Running, with New task's card or the unfinished request; or that all is clear. */
function HomeQueue({
  need,
  work,
  tasks,
  now,
  go,
  onOpenRun,
  composer,
  unfinishedRow,
}: {
  need: Need
  work: ReturnType<typeof homeWork>
  tasks: TaskSummary[]
  now: number
  go: (route: Route) => void
  onOpenRun?: (run: string) => void
  composer: ReactNode
  unfinishedRow: ReactNode
}) {
  const [shownYou, setShownYou] = useState(SHOW_FIRST)
  const [shownRunning, setShownRunning] = useState(SHOW_FIRST)
  const { items, runningCount } = work
  const runningNodes = buildHomeRunningEntries({
    running: work.running,
    extraRuns: work.extraRuns,
    managed: work.managed,
    tasks,
    now,
  }).map((entry) => (
    <QueueRow
      key={entry.key}
      row={entry.row}
      onOpen={() => {
        if (entry.selectRunId) onOpenRun?.(entry.selectRunId)
        if (entry.taskId) go({ view: "task", id: entry.taskId, doc: null })
      }}
    />
  ))
  const unfiltered = need === ""
  const allClear = unfiltered && items.length === 0 && runningCount === 0
  if (composer === null && allClear)
    return (
      <div className="hq-top">
        <AllClear />
        {unfinishedRow}
      </div>
    )
  // The open card stands in for an empty Needs you.
  const showsNeedsYou = need === "you" || (unfiltered && (composer === null || items.length > 0))
  const showsRunning = need === "running" || (unfiltered && !allClear)
  return (
    <>
      {showsNeedsYou ? (
        <NeedsYouSection
          items={items}
          shown={shownYou}
          now={now}
          go={go}
          onMore={() => setShownYou((n) => n + SHOW_MORE)}
        />
      ) : null}
      {showsRunning ? (
        <RunningSection
          working={work.working}
          runningCount={runningCount}
          shown={shownRunning}
          nodes={runningNodes}
          onMore={() => setShownRunning((n) => n + SHOW_MORE)}
        />
      ) : null}
      {composer ?? unfinishedRow}
    </>
  )
}

export function Home({
  api,
  tasks,
  project,
  agent,
  need,
  go,
  reload,
  now = Date.now(),
  onNeed,
  onNewTask,
  unfinished = null,
  onContinueUnfinished,
  onDiscardUnfinished,
  card,
  cardOpen = false,
}: Props) {
  const memories = useHomeMemories(api.memory, project)
  const windows = useOptionalRuns()
  const work = homeWork({ tasks, project, agent, now }, windows?.runs)
  const { groups, items, runningCount } = work
  const unfiltered = need === ""
  const allClear = unfiltered && items.length === 0 && runningCount === 0
  // Nothing waits for the person: the page offers the next thing instead (Max, 23 December 2026).
  const calm = unfiltered && items.length === 0
  const slim = runningCount > 0
  const { composer, canStart } = useHomeCard({
    ...{ card, cardOpen, tasks, project, slim, calm, unfiltered, onNewTask },
    runs: windows?.runs,
  })
  const unfinishedRow =
    composer !== null
      ? null
      : buildUnfinishedRow(unfiltered, unfinished, onContinueUnfinished, onDiscardUnfinished)
  const finished = newestClosed(groups.shipped).filter((t) => t.earlier !== true)
  const merges = calm ? readyToMerge(finished) : []
  const shippedLately = finished.filter((task) => !merges.includes(task)).slice(0, 3)

  return (
    <main
      className="@container hf-home min-h-0 flex-1 overflow-auto"
      data-testid="home"
      data-scroll-root
    >
      <HomeHeader
        need={need}
        onNeed={onNeed}
        memories={memories}
        project={project}
        tasks={tasks}
        shippedCount={groups.shipped.length}
        archivedCount={groups.archived.length}
        onNewTask={composer === null ? onNewTask : undefined}
        clear={composer !== null && allClear}
        go={(route) => {
          if (route.view === "settings" && route.tab === "memory") revealLessons()
          go(route)
        }}
      />
      <div className="hf-grid">
        <div className="hf-main" data-testid="home-main-column">
          <HomeQueue
            need={need}
            work={work}
            tasks={tasks}
            now={now}
            go={go}
            onOpenRun={windows?.select}
            composer={composer}
            unfinishedRow={unfinishedRow}
          />
          {unfiltered ? <NoAgentSection tasks={work.idle} now={now} go={go} /> : null}
          {calm && card !== undefined ? (
            <PickUp
              merges={merges}
              project={project}
              limit={slim ? 3 : 4}
              canStart={canStart}
              go={go}
            />
          ) : null}
          {unfiltered ? (
            <ShippedLately
              shipped={shippedLately}
              now={now}
              go={go}
              onAll={() => onNeed("shipped")}
            />
          ) : null}
          {need === "shipped" ? (
            <Shipped
              api={api}
              shipped={newestClosed(groups.shipped)}
              archived={newestClosed(groups.archived)}
              now={now}
              go={go}
              reload={reload}
            />
          ) : null}
        </div>
      </div>
    </main>
  )
}
