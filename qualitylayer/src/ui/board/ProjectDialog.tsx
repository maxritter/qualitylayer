import { X } from "lucide-react"
import { useEffect, useRef } from "react"
import type { Project } from "../api.ts"
import type { Route } from "../hooks-route.ts"
import { useBoard, useBoardTargets } from "./api.ts"
import { AgentRequest } from "./ask.tsx"
import { BoardButton } from "./BoardParts.tsx"
import { CardDialog } from "./CardDialog.tsx"
import { ProjectPicker } from "./ProjectPicker.tsx"

type Go = (route: Route, replace?: boolean) => void
/** What the person starts from All projects, and where once they picked a project. */
export type Choice = { action: "idea" | "ask" | "feedback"; project?: string; card?: string }

export function ProjectDialog({
  choice,
  projects,
  choose,
  close,
  go,
}: {
  choice: Choice
  projects: Project[]
  choose: (choice: Choice) => void
  close: () => void
  go: Go
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const title =
    choice.action === "ask" ? "Ask agent" : choice.action === "idea" ? "New idea" : "Add feedback"
  const project = projects.find((p) => p.id === choice.project)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    dialog?.querySelector<HTMLInputElement>(".bb-picker input")?.focus()
    return () => dialog?.close()
  }, [])
  if (project && choice.action === "idea")
    return <ScopedCard project={project} id={choice.card} go={go} close={close} />
  return (
    <dialog
      ref={ref}
      className="board-ask"
      aria-label={title}
      onCancel={close}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      {project ? (
        <AgentRequest project={project.id} name={project.name} scope="Board" close={close} />
      ) : (
        <ProjectPicker
          title={title}
          projects={projects}
          close={close}
          pick={(p) =>
            choice.action === "feedback"
              ? go({ view: "board", project: p.id, inbox: true })
              : choose({ ...choice, project: p.id })
          }
        />
      )}
    </dialog>
  )
}

function ScopedCard({
  project,
  id,
  go,
  close,
}: {
  project: Project
  id?: string
  go: Go
  close: () => void
}) {
  const { board, act, busy, error } = useBoard(project.id)
  const { targets, saveCheckout } = useBoardTargets(project.id)
  const card = board?.cards.find((c) => c.id === id)
  if (!board || (id && !card))
    return (
      <OpeningCard
        title={id ? "Opening idea" : "New idea"}
        error={error}
        loaded={!!board}
        close={close}
      />
    )
  return (
    <CardDialog
      key={card?.id ?? "new"}
      board={board}
      card={card}
      project={project.id}
      projectName={project.name}
      reports={[]}
      go={go}
      close={close}
      busy={busy}
      error={error}
      canReorder={false}
      targets={targets}
      onSaveCheckout={saveCheckout}
      mutate={async (action) => {
        try {
          await act(action)
          return true
        } catch {
          return false
        }
      }}
    />
  )
}

/** Stands in for the card while its board loads, and says when the card cannot be shown. */
function OpeningCard({
  title,
  error,
  loaded,
  close,
}: {
  title: string
  error: string
  loaded: boolean
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => dialog?.close()
  }, [])
  const [heading, text] = error
    ? ["Could not open idea", error]
    : loaded
      ? ["Unavailable", "This idea is unavailable."]
      : ["Opening idea", "Loading idea…"]
  return (
    <dialog
      ref={ref}
      className="bb-dialog"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div className="bb-edit">
        <div className="bb-dialog-header bb-row">
          <h2>
            <strong>{heading}</strong>
          </h2>
          <BoardButton className="bb-push" label="Close card" icon={X} quiet onClick={close} />
        </div>
        <div className="bb-fields">
          <p className={error ? "bb-error" : "bb-empty"} role="status">
            {text}
          </p>
        </div>
      </div>
    </dialog>
  )
}
