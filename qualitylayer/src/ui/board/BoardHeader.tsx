import { ChevronDown, Plus, SlidersHorizontal } from "lucide-react"
import type { ReactNode } from "react"
import { AGENT_DISPLAY_ORDER } from "../../core/agents/ids.ts"
import type { BoardState } from "../../core/board/types.ts"
import type { Project } from "../api.ts"
import type { Route } from "../hooks-route.ts"
import { PageHead, PageScope, PageSearch } from "../kit/PageHead.tsx"
import { BoardButton } from "./BoardParts.tsx"
import { agentName, type BoardMachine, cardMachine, visibleCards } from "./presentation.ts"
import type { BoardFilterState } from "./use-board-filters.ts"

/** The lanes' part of the header: their filters, and what stops cards from starting. */
export type BoardView = {
  filters: BoardFilterState
  owners: { board: BoardState }[]
  machines?: BoardMachine[]
  status?: ReactNode
  action?: ReactNode
}

/** Two projects of one name are told apart by their folders. */
function scopes(projects: Project[]) {
  const counts = new Map<string, number>()
  for (const { name } of projects) counts.set(name, (counts.get(name) ?? 0) + 1)
  return projects.map(({ id, name, paths }) => ({
    id,
    name,
    hint: (counts.get(name) ?? 0) > 1 ? paths[0] : undefined,
  }))
}

export function BoardHeader({
  projects,
  project,
  go,
  ask,
  add,
  disabled,
  notice,
  view,
}: {
  projects: Project[]
  project?: string
  go: (r: Route) => void
  ask: ReactNode
  add: () => void
  disabled: boolean
  notice?: ReactNode
  /** Given once the lanes show. */
  view?: BoardView
}) {
  const count = view && matches(view)
  return (
    <PageHead
      className="bb-head"
      title="Board"
      lead={
        <>
          <PageScope
            projects={scopes(projects)}
            value={project ?? ""}
            onChange={(id) => go({ view: "board", project: id || undefined })}
          />
          {notice}
          {count === undefined ? view?.status : <ResultCount count={count} />}
        </>
      }
      search={
        view && (
          <>
            <PageSearch
              label="Find ideas"
              field={view.filters.field}
              value={view.filters.search}
              onChange={view.filters.setSearch}
              hideClear={count === 0}
            />
            <BoardFilter view={view} />
          </>
        )
      }
      actions={
        <>
          {view?.action}
          {ask}
          <BoardButton primary icon={Plus} label="New idea" disabled={disabled} onClick={add}>
            <span className="bb-fold-last">New idea</span>
          </BoardButton>
        </>
      }
    />
  )
}

/** How many cards the search and filter leave; undefined while neither is on. */
function matches({ filters, owners }: BoardView) {
  const { search, filter } = filters
  if (!search.trim() && filter === "all") return undefined
  return owners.reduce((n, { board }) => n + visibleCards(board, search, filter).length, 0)
}

function ResultCount({ count }: { count: number }) {
  return (
    <small className="pg-count" role="status">
      {count} {count === 1 ? "result" : "results"}
    </small>
  )
}

/** Offers only the agents and machines some card uses. */
function BoardFilter({ view: { filters, owners, machines } }: { view: BoardView }) {
  const { filter, setFilter } = filters
  const cards = owners.flatMap(({ board }) => board.cards.filter((c) => c.state !== "archived"))
  const agents = AGENT_DISPLAY_ORDER.filter(
    (id) => filter === id || cards.some((card) => card.agent === id),
  )
  // An unpaired machine a card or the chosen filter names stays listed by its id.
  const chosen = filter.startsWith("machine:") && filter !== "machine:local" ? filter.slice(8) : ""
  const named = new Set([...cards.map(cardMachine), chosen].filter((id): id is string => !!id))
  const paired = [...named].map((id) => machines?.find((m) => m.id === id) ?? { id, name: id })
  return (
    <span className="pg-pick">
      <SlidersHorizontal size={14} aria-hidden="true" />
      <select
        aria-label="Filter cards"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      >
        <option value="all">All cards</option>
        <option value="needs-you">Needs you</option>
        <option value="blocked">Blocked</option>
        <option value="high">High priority</option>
        {(paired.length > 0 || filter.startsWith("machine:")) && (
          <optgroup label="Machine">
            <option value="machine:local">This Mac</option>
            {paired.map((m) => (
              <option key={m.id} value={`machine:${m.id}`}>
                {m.name}
              </option>
            ))}
          </optgroup>
        )}
        {agents.map((id) => (
          <option key={id} value={id}>
            {agentName(id)}
          </option>
        ))}
        <option value="archived">Archived</option>
      </select>
      <ChevronDown size={14} aria-hidden="true" />
    </span>
  )
}
