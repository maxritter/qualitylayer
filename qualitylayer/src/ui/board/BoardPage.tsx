import { RotateCcw, X } from "lucide-react"
import { type ComponentProps, useMemo, useState } from "react"
import type { BoardAction, BoardState } from "../../core/board/types.ts"
import type { Project } from "../api.ts"
import type { Route } from "../hooks-route.ts"
import { PageHead } from "../kit/PageHead.tsx"
import { useWatchOnly } from "../kit/WatchOnly.tsx"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { projectLabel } from "../sidebar/project-model.ts"
import { AcrossProjects } from "./AcrossProjects.tsx"
import { useBoard, useBoardTargets } from "./api.ts"
import { AskAgent } from "./ask.tsx"
import { BoardHeader, type BoardView } from "./BoardHeader.tsx"
import { InboxView } from "./BoardLists.tsx"
import { BoardButton, type BoardTab } from "./BoardParts.tsx"
import { ActivityView, GroupingView, HistoryView, startsControls } from "./BoardViews.tsx"
import { CardDialog } from "./CardDialog.tsx"
import { Overview } from "./Overview.tsx"
import { useBoardFilters } from "./use-board-filters.ts"
import { useBoardTab, useFocusReturn, useOpenedEntry } from "./use-board-page.ts"
import "./board.css"

type BoardPageProps = {
  projects: Project[]
  project: string
  card?: string
  inbox?: boolean
  go: (route: Route, replace?: boolean) => void
}

export function BoardPage(
  raw: Omit<BoardPageProps, "project"> & { project?: string; all?: boolean },
) {
  // The Board names each project as the sidebar does: the person's label, else its own name.
  const looks = useProjectLooks()
  const projects = useMemo(
    () => raw.projects.map((project) => ({ ...project, name: projectLabel(project, looks) })),
    [raw.projects, looks],
  )
  const props = { ...raw, projects }
  // Its ideas are read only with the key, so a browser without it reads why instead of an empty page.
  if (useWatchOnly())
    return (
      <main className="bb-page" aria-label="Board">
        <PageHead title="Board" />
        <p className="bb-empty" role="status">
          This browser may only watch, and the Board opens only in the App.
        </p>
      </main>
    )
  if (!props.project || props.all)
    return (
      <AcrossProjects
        projects={props.projects}
        go={props.go}
        inbox={props.inbox && !props.card}
        opened={
          props.all && props.project && props.card
            ? { project: props.project, card: props.card }
            : undefined
        }
      />
    )
  return <ProjectBoard key={props.project} {...props} project={props.project} />
}

function ProjectBoard(props: BoardPageProps) {
  const { projects, project, card: cardId, inbox, go } = props
  const page = useProjectBoard(props)
  const { board, busy, refresh, tab, grouping, modal, card, reports, problem } = page
  const name = projects.find(({ id }) => id === project)?.name
  return (
    <main className="bb-page" aria-label="Project board">
      <BoardHeader
        projects={projects}
        project={project}
        go={go}
        add={() => {
          page.setGrouping(false)
          page.newIdea()
        }}
        ask={<AskAgent project={project} name={name} />}
        disabled={!board || busy}
        tab={grouping ? undefined : tab}
        inbox={board?.inbox.length}
        view={overviewTools(page, go)}
        onTab={(next) => {
          page.showTab(next)
          // The address follows Inbox, so Back from a card returns to the tab that was open.
          if ((next === "Inbox") !== Boolean(inbox))
            go(
              {
                view: "board",
                project,
                ...(next === "Inbox" ? { inbox: true } : {}),
              },
              true,
            )
        }}
      />
      <div className="bb-surface">
        {!modal && problem && (
          <p role="alert" className="bb-error">
            {problem}
            {!board && (
              <BoardButton icon={RotateCcw} onClick={refresh}>
                Retry
              </BoardButton>
            )}
          </p>
        )}
        {!board && !page.error && (
          <p className="bb-empty" role="status">
            {project ? "Loading board…" : "Choose a project to open its board."}
          </p>
        )}
        {board && cardId && !card && (
          <p className="bb-error" role="alert">
            This idea is unavailable.
            <BoardButton quiet icon={X} onClick={page.close}>
              Dismiss
            </BoardButton>
          </p>
        )}
        {board && <BoardBody board={board} page={page} go={go} />}
        {board && modal && (
          <CardDialog
            key={card?.id ?? "new"}
            card={card}
            board={board}
            project={project}
            projectName={name ?? project}
            reports={grouping ? reports : []}
            go={go}
            close={page.close}
            busy={busy}
            mutate={page.mutate}
            error={problem}
            targets={page.targets}
            onSaveCheckout={page.saveCheckout}
          />
        )}
      </div>
    </main>
  )
}

type ProjectBoardState = ReturnType<typeof useProjectBoard>

function useProjectBoard({ project, card: cardId, inbox, go }: BoardPageProps) {
  const { board, error, busy, act, refresh } = useBoard(project)
  const { targets, saveCheckout } = useBoardTargets(project)
  const [tab, setTab] = useBoardTab(inbox, cardId)
  const filters = useBoardFilters()
  const [editingNew, setEditingNew] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [grouping, setGrouping] = useState(false)
  const [localError, setLocalError] = useState("")
  const card = board?.cards.find((item) => item.id === cardId)
  const reports = board?.inbox.filter((report) => selected.includes(report.id)) ?? []
  const pushed = useOpenedEntry(cardId)
  const modal = editingNew || !!card
  const remember = useFocusReturn(modal)

  function open(id: string) {
    setLocalError("")
    remember()
    pushed.current = true
    go({ view: "board", project, card: id })
  }

  function newIdea() {
    setLocalError("")
    remember()
    setEditingNew(true)
  }

  function close() {
    setLocalError("")
    setEditingNew(false)
    if (!cardId) return
    if (pushed.current) {
      pushed.current = false
      window.history.back()
    } else go({ view: "board", project }, true)
  }

  function showTab(name: BoardTab) {
    setTab(name)
    setGrouping(false)
    setLocalError("")
  }

  async function mutate(action: BoardAction) {
    setLocalError("")
    try {
      await act(action)
      if (action.reports?.length) {
        // Grouped reports land on Overview, so closing replaces the entry instead of going Back.
        pushed.current = false
        setGrouping(false)
        setSelected([])
        setTab("Overview")
      }
      return true
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : String(reason))
      return false
    }
  }

  return {
    ...{ board, error, busy, refresh, targets, saveCheckout, problem: localError || error },
    ...{ tab, setTab, showTab, filters },
    ...{ grouping, setGrouping, selected, setSelected, reports },
    ...{ card, modal, open, newIdea, close, mutate },
  }
}

/** The header's row over the lanes; the other tabs have nothing to narrow. */
function overviewTools(
  { board, targets, tab, grouping, filters, busy, refresh, mutate }: ProjectBoardState,
  go: BoardPageProps["go"],
): BoardView | undefined {
  if (!board || grouping || tab !== "Overview") return undefined
  const machines = targets?.machines
  return {
    ...{ filters, machines, owners: [{ board }] },
    ...startsControls({ board, machines, busy, refresh, mutate, go }),
  }
}

/** The open tab's content, or the feedback being added to an idea. */
function BoardBody({
  board,
  page,
  go,
}: {
  board: BoardState
  page: ProjectBoardState
  go: ComponentProps<typeof Overview>["go"]
}) {
  const { tab, grouping, reports, selected, open, newIdea, mutate, busy, filters } = page
  if (grouping)
    return (
      <GroupingView
        board={board}
        reports={reports}
        back={() => page.setGrouping(false)}
        newIdea={newIdea}
        open={open}
      />
    )
  if (tab === "Inbox")
    return (
      <InboxView
        reports={board.inbox}
        selected={selected}
        select={page.setSelected}
        group={() => page.setGrouping(true)}
        mutate={mutate}
        busy={busy}
      />
    )
  if (tab === "Activity") return <ActivityView board={board} open={open} />
  if (tab === "History") return <HistoryView board={board} open={open} />
  return (
    <Overview
      board={board}
      search={filters.search}
      filter={filters.filter}
      add={newIdea}
      open={open}
      go={go}
      history={() => page.setTab("History")}
      mutate={mutate}
      busy={busy}
      machines={page.targets?.machines}
      controls={filters}
    />
  )
}
