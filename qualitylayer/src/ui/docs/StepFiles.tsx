// The Markdown behind the steps, under its own tab: which of the three files is read, and whether it is the
// one for the person or the one for the agents. The page under it is the reader that Files opens too.

import { BotIcon, UserRoundIcon } from "lucide-react"
import { type ReactNode, useEffect, useState } from "react"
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
import { useTaskBar } from "../shell/bar-slots.tsx"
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

const NOT_YET: Record<Step, string> = {
  plan: "No file yet. The agent writes it while it plans.",
  implement: "No file yet. The agents write it while they build.",
  verify: "No file yet. The agents write it while they check.",
}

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
  const { missing } = useTaskBar()
  /** A step chosen here whose file is not there yet: the page says so and the address stays. */
  const [empty, setEmpty] = useState<Step | null>(null)
  const sentence = empty === null ? null : NOT_YET[empty]
  useEffect(() => {
    missing.set(sentence)
    return () => missing.set(null)
  }, [missing, sentence])
  if (shown === null) return null
  const { whose } = shown
  const step = empty ?? shown.step
  const there = (wanted: Step) => task.files.find(({ role, exists }) => role === wanted && exists)
  const pick = (next: Step, reader: Whose) => {
    const found = there(next) !== undefined
    setEmpty(found ? null : next)
    if (found) onOpen(nameOf(next, reader))
  }
  const file: TaskFile | undefined = there(shown.step)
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
      <Segmented
        value={step}
        options={FILES}
        onChange={(next) => pick(next, whose)}
        label="File"
        size="sm"
      />
      <Segmented
        value={whose}
        options={READERS.map((reader) => ({ ...reader, disabled: empty !== null }))}
        onChange={(next) => pick(step, next)}
        label="Written for"
        size="sm"
      />
    </div>
  )
}
