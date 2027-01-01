import { RotateCcw, X } from "lucide-react"
import { useMemo, useState } from "react"
import type { BoardAction } from "../../core/board/types.ts"
import type { Project } from "../api.ts"
import type { Route } from "../hooks-route.ts"
import { PageHead } from "../kit/PageHead.tsx"
import { useWatchOnly } from "../kit/WatchOnly.tsx"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { projectLabel } from "../sidebar/project-model.ts"
import { AcrossProjects } from "./AcrossProjects.tsx"
import { useBoard, useBoardTargets } from "./api.ts"
import { AskAgent } from "./ask.tsx"
import { troubleControls } from "./BoardControls.tsx"
import { BoardHeader, type BoardView } from "./BoardHeader.tsx"
import { BoardButton } from "./BoardParts.tsx"
import { CardDialog } from "./CardDialog.tsx"
import { Overview } from "./Overview.tsx"
import { useBoardFilters } from "./use-board-filters.ts"
import { useFocusReturn, useOpenedEntry } from "./use-board-page.ts"
import "./board.css"

type BoardPageProps = {
  projects: Project[]
  project: string
  card?: string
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
  const { projects, project, card: cardId, go } = props
  const page = useProjectBoard(props)
  const { board, busy, refresh, modal, card, problem } = page
  const name = projects.find(({ id }) => id === project)?.name
  return (
    <main className="bb-page" aria-label="Project board">
      <BoardHeader
        projects={projects}
        project={project}
        go={go}
        add={page.newIdea}
        ask={<AskAgent project={project} name={name} />}
        disabled={!board || busy}
        view={boardView(page, go)}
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
        {board && (
          <Overview
            board={board}
            search={page.filters.search}
            filter={page.filters.filter}
            add={page.newIdea}
            open={page.open}
            go={go}
            mutate={page.mutate}
            busy={busy}
            machines={page.targets?.machines}
            controls={page.filters}
          />
        )}
        {board && modal && (
          <CardDialog
            key={card?.id ?? "new"}
            card={card}
            board={board}
            project={project}
            projectName={name ?? project}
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

function useProjectBoard({ project, card: cardId, go }: BoardPageProps) {
  const { board, error, busy, act, refresh } = useBoard(project)
  const { targets, saveCheckout } = useBoardTargets(project)
  const filters = useBoardFilters()
  const [editingNew, setEditingNew] = useState(false)
  const [localError, setLocalError] = useState("")
  const card = board?.cards.find((item) => item.id === cardId)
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

  async function mutate(action: BoardAction) {
    setLocalError("")
    try {
      await act(action)
      return true
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : String(reason))
      return false
    }
  }

  return {
    ...{ board, error, busy, refresh, targets, saveCheckout, problem: localError || error },
    ...{ filters, card, modal, open, newIdea, close, mutate },
  }
}

function boardView(
  { board, targets, filters, busy, refresh, mutate }: ProjectBoardState,
  go: BoardPageProps["go"],
): BoardView | undefined {
  if (!board) return undefined
  const machines = targets?.machines
  const owners = [{ board }]
  return {
    ...{ filters, machines, owners },
    sorting: {
      on: board.sortNew === true,
      toggle: () => void mutate({ op: "sort-new", sortNew: board.sortNew !== true }),
    },
    ...troubleControls(owners, { machines, busy, refresh, go }),
  }
}
