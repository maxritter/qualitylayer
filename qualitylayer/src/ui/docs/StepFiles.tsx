// The Markdown behind the steps, under its own tab: which of the files that are written is read. The page
// under it is the reader that Files opens too.

import { BotIcon, UserRoundIcon } from "lucide-react"
import type { ReactNode } from "react"
import {
  agentFileOf,
  agentRoleOf,
  NAMES,
  roleOf,
  STEPS,
  type Step,
  type TaskFile,
} from "../../core/docs/names.ts"
import type { Api, TaskDetail } from "../api.ts"
import { Segmented } from "../Segmented.tsx"
import { STEP_ICON } from "../shell/StepTrack.tsx"
import { FileInBar } from "./FileInBar.tsx"
import "./step-files.css"

type Whose = "you" | "agents"

/** The step and the reader a file is for; null for any other file. */
export function stepFileOf(name: string): { step: Step; whose: Whose } | null {
  const people = roleOf(name)
  if (people !== null) return { step: people, whose: "you" }
  const agents = agentRoleOf(name)
  return agents === null ? null : { step: agents, whose: "agents" }
}

const nameOf = (step: Step, whose: Whose) => (whose === "you" ? NAMES[step] : agentFileOf(step))

/** The files keep their own names: a factory calls its stages what it likes, these three stay. */
const FILES = STEPS.map((step) => {
  const Icon = STEP_ICON[step]
  return { id: step, label: NAMES[step], icon: <Icon aria-hidden="true" /> }
})
const READERS = [
  { id: "you" as const, label: "For you", icon: <UserRoundIcon aria-hidden="true" /> },
  { id: "agents" as const, label: "For agents", icon: <BotIcon aria-hidden="true" /> },
]

export function StepFiles({
  task,
  name,
  back,
  api,
  onOpen,
  onCopy,
}: {
  task: TaskDetail
  /** The file in view. */
  name: string
  back: { label: string; onClick: () => void }
  api: Api
  onOpen: (name: string) => void
  onCopy: (text: string, note: string) => void
}): ReactNode {
  const shown = stepFileOf(name)
  if (shown === null) return null
  const { step, whose } = shown
  const there = (wanted: Step): TaskFile | undefined =>
    task.files.find(({ role, exists }) => role === wanted && exists)
  const written = FILES.filter(({ id }) => there(id) !== undefined)
  const file = there(step)
  return (
    <div className="sf-bar" data-testid="step-files">
      <FileInBar
        detail={task}
        name={name}
        file={file && { ...file, name, path: file.path.replace(file.name, name) }}
        step
        back={back}
        api={api}
        onCopy={onCopy}
      />
      {written.length > 1 ? (
        <Segmented
          value={step}
          options={written}
          onChange={(next) => onOpen(nameOf(next, whose))}
          label="File"
          size="sm"
        />
      ) : null}
      {/* Until version 17: a task of 16.0 keeps a second file of each step for the agents. */}
      {task.agents?.length ? (
        <Segmented
          value={whose}
          options={READERS}
          onChange={(next) => onOpen(nameOf(step, next))}
          label="Written for"
          size="sm"
        />
      ) : null}
    </div>
  )
}
