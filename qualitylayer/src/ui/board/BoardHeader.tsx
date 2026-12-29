import { ChevronDown, Plus, SlidersHorizontal } from "lucide-react"
import type { ReactNode } from "react"
import { AGENT_DISPLAY_ORDER } from "../../core/agents/ids.ts"
import type { BoardCard, BoardState } from "../../core/board/types.ts"
import type { Project } from "../api.ts"
import type { Route } from "../hooks-route.ts"
import { PageHead, PageScope, PageSearch, PageTabs } from "../kit/PageHead.tsx"
import { BOARD_TABS, BoardButton, type BoardTab } from "./BoardParts.tsx"
import { agentName, type BoardMachine, cardMachine, visibleCards } from "./presentation.ts"
import type { BoardFilterState } from "./use-board-filters.ts"

/** The Overview's part of the header: its filters, and what stops cards from starting. */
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
  inbox,
  tab,
  onTab,
  notice,
  view,
}: {
  projects: Project[]
  project?: string
  go: (r: Route) => void
  ask: ReactNode
  add: () => void
  disabled: boolean
  inbox?: number
  tab?: BoardTab
  onTab: (name: BoardTab) => void
  notice?: ReactNode
  /** Given while the Overview shows its lanes. */
  view?: BoardView
}) {
  const count = view && matches(view)
  return (
    <PageHead
      title="Board"
      lead={
        <>
          <PageScope
            projects={scopes(projects)}
            value={project ?? ""}
            onChange={(id) => go({ view: "board", project: id || undefined })}
          />
          {notice}
        </>
      }
      search={
        view && (
          <PageSearch
            label="Find ideas"
            field={view.filters.field}
            value={view.filters.search}
            onChange={view.filters.setSearch}
            hideClear={count === 0}
          />
        )
      }
      actions={
        <>
          {ask}
          <BoardButton primary icon={Plus} disabled={disabled} onClick={add}>
            New idea
          </BoardButton>
        </>
      }
      tabs={
        <PageTabs
          label="Board views"
          active={tab}
          onSelect={onTab}
          tabs={BOARD_TABS.map(([name, icon]) => ({
            id: name,
            label: name,
            icon,
            count: name === "Inbox" ? inbox : undefined,
          }))}
        />
      }
      tools={view && <BoardTools view={view} count={count} />}
    />
  )
}

/** How many cards the search and filter leave; undefined while neither is on. */
function matches({ filters, owners }: BoardView) {
  const { search, filter } = filters
  if (!search.trim() && filter === "all") return undefined
  return owners.reduce((n, { board }) => n + visibleCards(board, search, filter).length, 0)
}

/** The Overview's row: the result count while filtering, else what stops new starts, then the filter. */
function BoardTools({ view, count }: { view: BoardView; count?: number }) {
  const { filters, owners, machines, status, action } = view
  return (
    <>
      {count === undefined ? (
        status
      ) : (
        <small className="pg-count" role="status">
          {count} {count === 1 ? "result" : "results"}
        </small>
      )}
      {action}
      <BoardFilter
        filter={filters.filter}
        setFilter={filters.setFilter}
        machines={machines}
        cards={owners.flatMap(({ board }) => board.cards.filter((c) => c.state !== "archived"))}
      />
    </>
  )
}

export function BoardFilter({
  filter,
  setFilter,
  machines,
  cards,
}: {
  filter: string
  setFilter: (s: string) => void
  machines?: { id: string; name: string }[]
  /** The Board's cards: the filter offers only the agents and machines some card uses. */
  cards: BoardCard[]
}) {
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
      </select>
      <ChevronDown size={14} aria-hidden="true" />
    </span>
  )
}
