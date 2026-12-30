// The running product of the task, in one line over the page of the stage it stands on: starting, where to
// open it, or what did not start. Nothing while none runs.

import { MonitorPlayIcon } from "lucide-react"
import type { TaskDetail } from "../api.ts"
import { isCurrent, type StagePlace } from "./progress/place.ts"

type Environment = NonNullable<TaskDetail["environment"]>

const WORDS = {
  starting: "Environment starting",
  running: "Environment running",
  failed: "Environment did not start",
}

/** What a browser can open; a database answers nobody there. */
const pages = ({ parts }: Environment) =>
  parts.flatMap(({ id, open }) => (open?.startsWith("http") ? [{ id, open }] : []))

function Rest({ environment }: { environment: Environment }) {
  const { state, parts, failed } = environment
  if (state === "starting") {
    const now = parts.find((part) => part.state === "starting")?.id
    return now ? <span>{now}</span> : null
  }
  if (failed)
    return (
      <span>
        {failed.id}: {failed.why.split("\n")[0]}
      </span>
    )
  return pages(environment).map(({ id, open }) => (
    <span key={id}>
      {id}{" "}
      <a className="q-link" href={open} target="_blank" rel="noreferrer" title={`Open ${id}`}>
        {open.replace(/^https?:\/\//, "").replace(/\/$/, "")}
      </a>
    </span>
  ))
}

export function EnvironmentLine({ task, view }: { task: TaskDetail; view: StagePlace }) {
  const { environment } = task
  if (!environment || environment.state === "stopped" || !isCurrent(task, view)) return null
  return (
    <p className="env-line" data-state={environment.state} data-testid="environment-line">
      <MonitorPlayIcon size={14} aria-hidden="true" />
      <b>{WORDS[environment.state]}</b>
      <Rest environment={environment} />
    </p>
  )
}
