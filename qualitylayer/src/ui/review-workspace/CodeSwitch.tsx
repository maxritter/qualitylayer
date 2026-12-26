// `Progress | Code · 27` while agents work, `Result | Code · 61` at a stop, the word "files" in the tooltip: the same switch
// on every stage and in the code's own header. It is there as soon as the task has changed a file, in
// whatever stage that happened, and never before.

import {
  FileDiffIcon,
  FileTextIcon,
  ListTreeIcon,
  type LucideIcon,
  MessagesSquareIcon,
} from "lucide-react"
import { useEffect } from "react"
import { sharedValue } from "../hooks.ts"
import { openReviewWorkspace } from "./open.ts"
import { useTaskCode } from "./useTaskCode.ts"
import "./code-switch.css"

/** The other side's name: what agents do now, the page before or after the build, or the Chat. */
export type SwitchWord = "Progress" | "Page" | "Result" | "Chat"

const WORD_ICON: Record<SwitchWord, LucideIcon> = {
  Progress: ListTreeIcon,
  Page: FileTextIcon,
  Result: FileTextIcon,
  Chat: MessagesSquareIcon,
}

/** What the stage behind the open code calls its side; its switch says so while it is on screen. */
const behind = sharedValue<SwitchWord>("Page")
export const useSwitchWord = behind.use

export const filesWord = (files: number) => (files === 1 ? "1 file" : `${files} files`)

/** The switch itself, for a side that knows what the other one is. */
export function Switch({
  word,
  files,
  side,
  onPage,
  onCode,
}: {
  word: SwitchWord
  files: number
  side: "page" | "code"
  onPage?: () => void
  onCode?: () => void
}) {
  const Icon = WORD_ICON[word]
  return (
    <fieldset className="code-switch" data-testid="code-switch">
      <legend className="sr-only">What this stage shows</legend>
      <button type="button" aria-pressed={side === "page"} onClick={onPage}>
        <Icon size={14} aria-hidden="true" />
        {word}
      </button>
      <button
        type="button"
        aria-pressed={side === "code"}
        title={`The code: ${filesWord(files)} changed`}
        onClick={onCode}
      >
        <FileDiffIcon size={14} aria-hidden="true" />
        <span>
          Code · {files}
          <span className="sr-only">{files === 1 ? " file" : " files"}</span>
        </span>
      </button>
    </fieldset>
  )
}

/** On a stage's page: choosing Code opens the task's code over it. */
export function CodeSwitch({ taskId, word }: { taskId: string; word: SwitchWord }) {
  const files = useTaskCode(taskId)?.files ?? 0
  useEffect(() => behind.set(word), [word])
  if (files === 0) return null
  return <Switch word={word} files={files} side="page" onCode={() => openReviewWorkspace(taskId)} />
}
