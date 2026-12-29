import { CheckIcon, CircleIcon, LoaderCircleIcon } from "lucide-react"
import type { TaskDetail } from "../api.ts"

type NeedsList = NonNullable<NonNullable<TaskDetail["live"]>["needs"]>
type NotesList = NonNullable<NonNullable<TaskDetail["changesRequested"]>["notes"]>
function StateGlyph({ state }: { state: "done" | "active" | "idle" }) {
  if (state === "done") return <CheckIcon aria-hidden="true" />
  if (state === "active") return <LoaderCircleIcon aria-hidden="true" />
  return <CircleIcon aria-hidden="true" />
}

export function SetNeedsRows({ needs }: { needs: NeedsList }) {
  return (
    <>
      {needs
        .filter((need) => need.state === "set")
        .map((need) => (
          <li key={`need-${need.for}`} data-state="next">
            <CircleIcon aria-hidden="true" />
            <span>
              {need.what}
              <small>You said it's set. The agent has not confirmed it yet.</small>
            </span>
            <small>saved</small>
          </li>
        ))}
    </>
  )
}

export function RequestedNotesRows({ notes }: { notes: NotesList }) {
  return (
    <>
      {notes.map((note) => {
        const glyph =
          note.state === "done" || note.state === "checked"
            ? "done"
            : note.state === "picked"
              ? "active"
              : "idle"
        return (
          <li key={note.id} data-state={note.state}>
            <StateGlyph state={glyph} />
            <span>
              {note.what}
              {note.reply !== undefined ? <small>{note.reply}</small> : null}
            </span>
            <small>{note.state === "picked" ? "picked up" : note.state}</small>
          </li>
        )
      })}
    </>
  )
}
