import { ArrowLeftIcon, BrainIcon, ChevronRightIcon, CircleCheckIcon, PlusIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import { asksInChat } from "../core/interaction-shell/status.ts"
import type { MemoryOverview } from "../memory-contracts.ts"
import { useTerminalLayout } from "./agent-window/layout.tsx"
import type { TaskSummary } from "./api.ts"
import { idleRow, needsRow } from "./home-rows.ts"
import type { Route } from "./hooks.ts"
import { jumpToItem } from "./jump.ts"
import { PageHead } from "./kit/PageHead.tsx"
import { WhoMark } from "./kit/WhoMark.tsx"
import type { ForYouItem, Need } from "./model.ts"
import { useOptionalRuns } from "./run-context.tsx"
import { preferredBuildRun } from "./runs-api.ts"
import { Queue, QueueRow, SHOW_MORE } from "./shell/HomeQueue.tsx"
import { NeedsYouBeacon } from "./shell/NeedsYouBeacon.tsx"
import { useNeedsYouInbox } from "./shell/needs-you-count.tsx"
import { Hint } from "./sidebar/Hint.tsx"
import { useProjectLooks } from "./sidebar/look-context.tsx"
import { projectLabel } from "./sidebar/project-model.ts"
import { StepMark } from "./sidebar/StepMark.tsx"

export function ForYouRow({
  item,
  now,
  go,
}: {
  item: ForYouItem
  now: number
  go: (route: Route) => void
}) {
  const runs = useOptionalRuns()
  const terminalLayout = useTerminalLayout()
  const own = item.own
  const row = needsRow(item, {
    now,
    building: !!preferredBuildRun(runs?.runs ?? [], own.task.id),
  })
  return (
    <QueueRow
      row={row}
      onOpen={() => {
        if (item.agentIssue) runs?.select(item.agentIssue.run)
        go(item.action.route)
        if (asksInChat(own.task, now)) terminalLayout?.setPanel("terminal")
        if (item.focus) jumpToItem(item.focus)
      }}
    />
  )
}

const HEADINGS: Record<Need, string> = {
  "": "Home",
  you: "Needs attention",
  running: "Running",
  shipped: "Finished and archived",
}

/** The saved lessons, by count; they open in Settings, on the project Home is narrowed to. */
function SavedLessons({
  memories,
  project,
  go,
}: {
  memories: MemoryOverview | null
  project: string
  go: (route: Route) => void
}) {
  if (memories === null || memories.total === 0) return null
  const { total, enabled } = memories
  const noun = total === 1 ? "lesson" : "lessons"
  const paused = enabled ? "" : " · paused"
  return (
    <Hint label={`${total} saved ${noun}${paused}`} side="bottom">
      <button
        type="button"
        className="q-btn quiet sm"
        aria-label={`${total} saved ${noun}${paused}`}
        onClick={() =>
          go({ view: "settings", tab: "memory", ...(project ? { memoryProject: project } : {}) })
        }
      >
        <BrainIcon size={14} aria-hidden="true" />
        {total} {noun}
        {paused}
      </button>
    </Hint>
  )
}

/** What the title is narrowed to: one project, or how much of the past is listed. */
function headScope(need: Need, project: string | undefined, shipped: number, archived: number) {
  const past = need === "shipped" && `${shipped} finished · ${archived} archived · newest first`
  return [project && `${project} only`, past].filter(Boolean).join(" · ")
}

export function HomeHeader({
  need,
  onNeed,
  memories,
  project,
  tasks,
  shippedCount,
  archivedCount,
  go,
  onNewTask,
  clear = false,
}: {
  need: Need
  onNeed: (need: Need) => void
  memories: MemoryOverview | null
  project: string
  tasks: readonly TaskSummary[]
  shippedCount: number
  archivedCount: number
  go: (route: Route) => void
  /** Absent while the card stands open on the page. */
  onNewTask?: (button: HTMLElement) => void
  /** Nothing waits and nothing runs, said beside the title where the card takes the page. */
  clear?: boolean
}) {
  // The Needs you list says it all where it shows; the pill stands in for it on the other views, and
  // for a question that belongs to no task.
  const listsNeeds = need === "" || need === "you"
  const asksElsewhere = useNeedsYouInbox().questions.some((entry) => entry.question !== null)
  const looks = useProjectLooks()
  const known = tasks.find((task) => task.project === project)?.projectName
  const name = project && projectLabel({ id: project, name: known ?? project }, looks)
  const scope = headScope(need, name, shippedCount, archivedCount)
  return (
    <PageHead
      title={HEADINGS[need]}
      back={
        need === "" ? undefined : (
          <button className="q-btn quiet sm" type="button" onClick={() => onNeed("")}>
            <ArrowLeftIcon size={15} aria-hidden="true" /> Home
          </button>
        )
      }
      lead={
        <>
          {scope ? <span className="pg-count">{scope}</span> : null}
          {clear ? (
            <span className="hp-clear" data-testid="all-clear">
              <CircleCheckIcon size={14} aria-hidden="true" />
              All clear
            </span>
          ) : null}
        </>
      }
      actions={
        <>
          {listsNeeds && !asksElsewhere ? null : <NeedsYouBeacon />}
          <SavedLessons memories={memories} project={project} go={go} />
          {onNewTask ? (
            <button
              type="button"
              className="q-btn sm primary"
              onClick={(event) => onNewTask(event.currentTarget)}
            >
              <PlusIcon size={14} aria-hidden="true" />
              New task
            </button>
          ) : null}
        </>
      }
    />
  )
}

export function NeedsYouSection({
  items,
  shown,
  now,
  go,
  onMore,
}: {
  items: ForYouItem[]
  shown: number
  now: number
  go: (route: Route) => void
  onMore: () => void
}) {
  return (
    <section
      className="hf-section hf-job"
      data-job="you"
      data-empty={items.length === 0 ? "true" : undefined}
      data-testid="needs-you"
      aria-labelledby="hf-needs-you"
    >
      <header className="hf-section-header">
        <h2 id="hf-needs-you">
          <WhoMark who={items.length > 0 ? "you" : "done"} />
          Needs you
        </h2>
        <span className="hf-count">{items.length}</span>
      </header>
      {items.length > 0 ? (
        <Queue total={items.length} shown={shown} onMore={onMore}>
          {items.slice(0, shown).map((item) => (
            <ForYouRow key={item.key} item={item} now={now} go={go} />
          ))}
        </Queue>
      ) : null}
    </section>
  )
}

export function RunningSection({
  working,
  runningCount,
  shown,
  nodes,
  onMore,
}: {
  working: number
  runningCount: number
  shown: number
  nodes: ReactNode[]
  onMore: () => void
}) {
  return (
    <section
      className="hf-section hf-job"
      data-job="agents"
      data-testid="in-progress"
      aria-labelledby="hf-running"
    >
      <header className="hf-section-header">
        <h2 id="hf-running">
          <WhoMark who={working > 0 ? "agent" : "done"} />
          Running
        </h2>
        <span className="hf-count">{runningCount}</span>
      </header>
      {runningCount > 0 ? (
        <Queue total={runningCount} shown={shown} onMore={onMore}>
          {nodes.slice(0, shown)}
        </Queue>
      ) : null}
    </section>
  )
}

/** They wait for nobody, so fewer stand open than in the two queues above. */
const IDLE_FIRST = 5

/** Open tasks nobody works on that ask nothing: quiet, after Running, left out when there are none. */
export function NoAgentSection({
  tasks,
  now,
  go,
}: {
  tasks: readonly TaskSummary[]
  now: number
  go: (route: Route) => void
}) {
  const [shown, setShown] = useState(IDLE_FIRST)
  const looks = useProjectLooks()
  if (tasks.length === 0) return null
  const left = tasks.length - shown
  return (
    <section
      className="hf-section hf-job"
      data-job="idle"
      data-testid="no-agent"
      aria-labelledby="hf-no-agent"
    >
      <header className="hf-section-header">
        <h2 id="hf-no-agent">
          <WhoMark who="todo" />
          No agent
        </h2>
        <span className="hf-count">{tasks.length}</span>
      </header>
      <ul className="hq-list">
        {tasks.slice(0, shown).map((task) => {
          const project = projectLabel({ id: task.project, name: task.projectName }, looks)
          const { step, words } = idleRow(task, now, project)
          return (
            <li key={task.id} data-testid="no-agent-line" data-task-id={task.id}>
              <button
                type="button"
                className="hq-row"
                onClick={() => go({ view: "task", id: task.id, doc: null })}
              >
                <span className="hq-mark">
                  {step === null ? <WhoMark who="todo" /> : <StepMark step={step} tone="wait" />}
                </span>
                <span className="hq-t">{task.title}</span>
                <span className="hq-meta">{words}</span>
                <ChevronRightIcon size={14} className="hq-ic" aria-hidden="true" />
              </button>
            </li>
          )
        })}
        {left > 0 ? (
          <li>
            <button
              type="button"
              className="hf-more"
              onClick={() => setShown((count) => count + SHOW_MORE)}
            >
              Show {Math.min(left, SHOW_MORE)} more
              {left > SHOW_MORE ? ` of ${left}` : ""}
            </button>
          </li>
        ) : null}
      </ul>
    </section>
  )
}
