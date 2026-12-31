import { Pause, RotateCcw } from "lucide-react"
import { useCallback, useMemo, useState } from "react"
import type { BoardAction, ProjectBoard } from "../../core/board/types.ts"
import type { Project } from "../api.ts"
import type { Route } from "../hooks-route.ts"
import { writeBoard } from "./api.ts"
import { AskAgentButton } from "./ask.tsx"
import { troubleControls } from "./BoardControls.tsx"
import { BoardHeader } from "./BoardHeader.tsx"
import { BoardButton } from "./BoardParts.tsx"
import { Overview } from "./Overview.tsx"
import { type Choice, ProjectDialog } from "./ProjectDialog.tsx"
import { usePairedMachines } from "./paired-machines.ts"
import { cardMachine } from "./presentation.ts"
import { useBoardFilters } from "./use-board-filters.ts"
import { useFocusReturn, useOpenedEntry } from "./use-board-page.ts"
import { useCollection } from "./use-collection.ts"

type Go = (route: Route, replace?: boolean) => void
type AcrossProjectsProps = {
  projects: Project[]
  go: Go
  /** The card the route opens over All projects, so Back, reload and links keep it. */
  opened?: { project: string; card: string }
}

const NO_CHECKOUT = "Open the project checkout to view this card."

/** Every project's board and the machines their cards run on. */
function useBoards(projects: Project[]) {
  const { collection, error, refresh: refreshBoards } = useCollection()
  const remoteProject = collection?.boards.find((g) =>
    g.board.cards.some((c) => c.state !== "archived" && cardMachine(c)),
  )?.project
  const { machines, refresh: refreshMachines } = usePairedMachines(remoteProject)
  const refresh = useCallback(() => {
    refreshBoards()
    refreshMachines()
  }, [refreshBoards, refreshMachines])
  // Each board carries its project's name as `projects` gives it (the sidebar's label).
  const groups = useMemo(
    () =>
      (collection?.boards ?? []).map((group) => {
        const name = projects.find(({ id }) => id === group.project)?.name
        return name ? { ...group, name } : group
      }),
    [collection, projects],
  )
  return { collection, error, machines, groups, refresh }
}

/** Writes one card at a time; a refused write says why and reads the boards again. */
function useBoardWrites(refresh: () => void) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState("")
  async function mutate(action: BoardAction, project?: string) {
    if (!project || busy) return false
    setBusy(true)
    setProblem("")
    try {
      await writeBoard(project, action)
      return true
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Could not update this card.")
      refresh()
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, problem, setProblem, mutate }
}

/** The card or dialog open over All projects, and what opening and closing one does. */
function useAcrossCards({ projects, go, opened }: AcrossProjectsProps, refresh: () => void) {
  const [choice, choose] = useState<Choice>()
  const { busy, problem, setProblem, mutate } = useBoardWrites(refresh)
  const known = (project?: string) => !!project && projects.some((p) => p.id === project)
  const openedChoice: Choice | undefined =
    opened && known(opened.project) ? { action: "idea", ...opened } : undefined
  const unavailable = !!opened && !openedChoice
  const shown = choice ?? openedChoice
  // A card opens through a loading dialog first, so the browser's own focus return lands on the
  // page body; hand focus back to the card or button that opened it once every dialog is gone.
  const rememberOpener = useFocusReturn(!!shown)
  const remember = () => {
    if (!shown) rememberOpener()
  }
  const pushed = useOpenedEntry(opened)
  function closeOpened() {
    if (!pushed.current) return go({ view: "board" }, true)
    pushed.current = false
    window.history.back()
  }
  function ask(next: Choice) {
    remember()
    choose(next)
  }
  function open(card: string, project?: string) {
    if (!known(project)) {
      setProblem(NO_CHECKOUT)
      return
    }
    setProblem("")
    remember()
    pushed.current = true
    go({ view: "board", project, card, all: true })
  }
  function retry() {
    setProblem("")
    if (unavailable) go({ view: "board" })
    refresh()
  }
  const close = () => (choice ? choose(undefined) : closeOpened())
  const notice = problem || (unavailable ? NO_CHECKOUT : "")
  return { shown, choose, close, ask, open, mutate, busy, notice, retry }
}

export function AcrossProjects(props: AcrossProjectsProps) {
  const { projects, go } = props
  const { collection, error, machines, groups, refresh } = useBoards(projects)
  const cards = useAcrossCards(props, refresh)
  const { shown, ask, open, busy } = cards
  const filters = useBoardFilters()
  const missing = collection?.unavailable.length
    ? `Could not load: ${collection.unavailable.join(", ")}`
    : ""
  const alert = cards.notice || error || missing
  const add = () => ask({ action: "idea" })
  const view = collection && {
    ...{ filters, machines, owners: groups },
    ...troubleControls(groups, { machines, busy, refresh, go }),
  }
  return (
    <main className="bb-page" aria-label="All project boards">
      <BoardHeader
        projects={projects}
        go={go}
        notice={<PausedPill groups={groups.filter((g) => g.board.paused)} go={go} />}
        ask={<AskAgentButton onClick={() => ask({ action: "ask" })} />}
        add={add}
        disabled={busy}
        view={view}
      />
      <div className="bb-surface">
        {!shown && alert && (
          <p className="bb-error" role="alert">
            {alert}{" "}
            <BoardButton icon={RotateCcw} onClick={cards.retry}>
              Retry
            </BoardButton>
          </p>
        )}
        {!collection && !error && (
          <p className="bb-empty" role="status">
            Loading boards…
          </p>
        )}
        {collection && (
          <Overview
            groups={groups}
            search={filters.search}
            filter={filters.filter}
            open={open}
            go={go}
            add={add}
            mutate={cards.mutate}
            busy={busy}
            machines={machines}
            controls={filters}
          />
        )}
        {shown && (
          <ProjectDialog
            key={shown.card ? `${shown.project}~${shown.card}` : (shown.project ?? "choose")}
            choice={shown}
            projects={projects}
            choose={cards.choose}
            go={go}
            close={cards.close}
          />
        )}
      </div>
    </main>
  )
}

function PausedPill({ groups, go }: { groups: ProjectBoard[]; go: Go }) {
  const [first] = groups
  if (!first) return null
  return (
    <button
      type="button"
      className="bb-paused-pill"
      title={`New starts paused in: ${groups.map((g) => g.name).join(", ")}`}
      onClick={() => go({ view: "board", project: first.project })}
    >
      <Pause size={12} aria-hidden="true" />
      <span>
        {groups.length === 1 ? `Paused · ${first.name}` : `${groups.length} projects paused`}
      </span>
    </button>
  )
}
