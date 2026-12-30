// What a person can pick up from a quiet Home, and nothing they did not record: approved changes that only
// wait for the merge, their own Board ideas, and, before the first task, the sessions their agents have.
import { ArrowUpRightIcon, CircleCheckIcon, GitPullRequestIcon, LightbulbIcon } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import type { HistorySession } from "../../core/agents/history-sessions.ts"
import type { BoardCard } from "../../core/board/types.ts"
import { forgeNameOf } from "../../core/ship/pr-address.ts"
import { inMergeOrder, mayMerge } from "../../core/ship/pr-merge-order.ts"
import type { Project, TaskSummary } from "../api.ts"
import { writeBoard } from "../board/api.ts"
import { agentName, blocked } from "../board/presentation.ts"
import { useCollection } from "../board/use-collection.ts"
import type { Route } from "../hooks.ts"
import { AgentMark } from "../kit/marks/index.ts"
import { runNewTaskResume } from "../new-task-actions.ts"
import type { NewTaskCard } from "../new-task-card.ts"
import { sessionAge } from "../new-task-state.ts"
import { useOptionalRuns } from "../run-context.tsx"
import { prWaits } from "../shell/lines.ts"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import { projectFacts } from "../sidebar/project-model.ts"
import "./pick-up.css"

type Go = (route: Route) => void

/** The pull request of a shipped task that only its merge is left for. */
const toMerge = ({ stage, pullRequest }: TaskSummary) =>
  stage === "shipped" && pullRequest ? inMergeOrder(pullRequest).find(mayMerge) : undefined

/** The tasks with a pull request that waits for nothing but its merge. */
export const readyToMerge = (tasks: readonly TaskSummary[]): TaskSummary[] =>
  tasks.filter((task) => !prWaits(task) && toMerge(task) !== undefined)

type Idea = { project: string; name: string; card: BoardCard }
const RANK = { high: 0, normal: 1, low: 2 } as const

/** The Board's ideas an agent could plan now, the most important first. */
function useIdeas(project: string): Idea[] {
  const { collection } = useCollection()
  return (collection?.boards ?? [])
    .filter((entry) => !project || entry.project === project)
    .flatMap(({ project: id, name, board }) =>
      board.paused
        ? []
        : board.cards
            .filter((card) => card.state === "idea" && !blocked(board, card.dependsOn))
            .map((card) => ({ project: id, name, card })),
    )
    .sort(
      (a, b) => RANK[a.card.priority] - RANK[b.card.priority] || b.card.updated - a.card.updated,
    )
}

function StartIdea({ idea }: { idea: Idea }) {
  const [busy, setBusy] = useState(false)
  const { card, project } = idea
  const start = async () => {
    setBusy(true)
    try {
      const { cards } = await writeBoard(project, { op: "start", id: card.id })
      // Another plan runs already: the idea waits its turn on the Board.
      if (cards.find(({ id }) => id === card.id)?.state === "scheduled")
        toast.success("Up next on the Board")
    } catch (cause) {
      setBusy(false)
      toast.error(cause instanceof Error ? cause.message : "The idea could not start.")
    }
  }
  return (
    <button
      type="button"
      className="q-btn sm"
      disabled={busy}
      aria-label={`Start planning ${card.title} with ${agentName(card.agent)}`}
      title={`Start planning with ${agentName(card.agent)}`}
      onClick={() => void start()}
    >
      <AgentMark agent={card.agent} size={14} />
      {busy ? "Starting…" : "Start planning"}
    </button>
  )
}

function Tile({ id, name }: { id: string; name: string }) {
  const facts = projectFacts({ id, name }, useProjectLooks())
  return (
    <span className="hp-project">
      <ProjectTile letters={facts.letters} color={facts.color} size="row" />
      {facts.label}
    </span>
  )
}

function Row({
  icon,
  title,
  disabled = false,
  onOpen,
  children,
  action,
}: {
  icon: ReactNode
  title: string
  disabled?: boolean
  onOpen: () => void
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <li className="hp-row">
      {icon}
      <button type="button" className="hp-title" title={title} disabled={disabled} onClick={onOpen}>
        {title}
      </button>
      <span className="hp-meta">{children}</span>
      {action ? <span className="hp-act">{action}</span> : null}
    </li>
  )
}

function MergeRow({ task, go }: { task: TaskSummary; go: Go }) {
  const { number, url } = toMerge(task) ?? { number: null, url: "" }
  return (
    <Row
      icon={<GitPullRequestIcon size={15} className="hq-ic" aria-hidden="true" />}
      title={task.title}
      onOpen={() => go({ view: "task", id: task.id, doc: null })}
      action={
        <a
          className="q-btn sm"
          href={url}
          target="_blank"
          rel="noreferrer"
          title={`Opens the pull request on ${forgeNameOf(url)}`}
        >
          Merge{number === null ? "" : ` #${number}`}
          <ArrowUpRightIcon size={13} aria-hidden="true" />
        </a>
      }
    >
      <span className="hp-pass">
        <CircleCheckIcon size={13} aria-hidden="true" />
        Checks passed
      </span>
      <Tile id={task.project} name={task.projectName} />
    </Row>
  )
}

/** One short list: what waits for a merge, then ideas, `limit` rows in all. */
export function PickUp({
  merges,
  project,
  limit,
  canStart,
  go,
}: {
  merges: readonly TaskSummary[]
  project: string
  limit: number
  /** Off where this browser may only watch. */
  canStart: boolean
  go: Go
}) {
  const ideas = useIdeas(project)
  const first = merges.slice(0, limit - (ideas.length > 0 ? 1 : 0))
  const rest = ideas.slice(0, limit - first.length)
  if (first.length + rest.length === 0) return null
  return (
    <section className="hf-section hp-section" aria-labelledby="hp-pick-up" data-testid="pick-up">
      <header className="hf-section-header">
        <h2 id="hp-pick-up">Pick up</h2>
        <button type="button" className="q-link hq-all" onClick={() => go({ view: "board" })}>
          Board
        </button>
      </header>
      <ul className="hq-list">
        {first.map((task) => (
          <MergeRow key={task.id} task={task} go={go} />
        ))}
        {rest.map((idea) => (
          <Row
            key={`${idea.project}~${idea.card.id}`}
            icon={<LightbulbIcon size={15} className="hq-ic" aria-hidden="true" />}
            title={idea.card.title}
            onOpen={() => go({ view: "board", project: idea.project, card: idea.card.id })}
            action={canStart ? <StartIdea idea={idea} /> : null}
          >
            <Tile id={idea.project} name={idea.name} />
          </Row>
        ))}
      </ul>
    </section>
  )
}

type Found = HistorySession & { project: Project; path: string }
/** As many folders are looked through before the first task; the rest open from New chat. */
const FOLDERS = 6

/** The newest sessions the person's agents already have in their projects. */
function useSessions(card: NewTaskCard): Found[] {
  const [found, setFound] = useState<Found[]>([])
  const { historyApi, projects } = card
  useEffect(() => {
    if (!historyApi) return
    const stop = new AbortController()
    const folders = projects.flatMap((project) => project.paths.map((path) => ({ project, path })))
    void Promise.all(
      folders.slice(0, FOLDERS).map(async (at) => {
        const { sessions } = await historyApi
          .sessions(at.path, stop.signal)
          .catch(() => ({ sessions: [] }))
        return sessions.map((session) => ({ ...session, ...at }))
      }),
    ).then((lists) => {
      if (!stop.signal.aborted) setFound(lists.flat().sort((a, b) => b.at - a.at))
    })
    return () => stop.abort()
  }, [historyApi, projects])
  return found
}

/** Before the first task: a session goes on as a Chat, as from New chat. */
export function Sessions({ card }: { card: NewTaskCard }) {
  const runs = useOptionalRuns()
  const sessions = useSessions(card)
  const started = useRef(false)
  const [resuming, setResuming] = useState<string | null>(null)
  const { historyApi } = card
  if (sessions.length === 0 || !historyApi) return null
  const resume = (session: Found) =>
    runNewTaskResume({
      session,
      runs,
      target: { project: session.project, path: session.path },
      historyApi,
      startedChat: started,
      setResuming,
      setProblem: (problem) => {
        if (problem) toast.error(problem)
      },
      onStarted: card.onStarted,
      onClose: () => {},
    })
  return (
    <section className="hf-section hp-section" aria-labelledby="hp-sessions" data-testid="sessions">
      <header className="hf-section-header">
        <h2 id="hp-sessions">Continue a session</h2>
      </header>
      <ul className="hq-list">
        {sessions.slice(0, 3).map((session) => (
          <Row
            key={session.id}
            icon={<AgentMark agent={session.agent} size={15} />}
            title={session.title}
            disabled={resuming !== null}
            onOpen={() => void resume(session)}
          >
            <Tile id={session.project.id} name={session.project.name} />
            <span className="hp-age">
              {resuming === session.id ? "Starting…" : sessionAge(session.at)}
            </span>
          </Row>
        ))}
      </ul>
    </section>
  )
}
