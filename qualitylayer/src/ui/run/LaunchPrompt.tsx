import { CheckIcon, CopyIcon, FolderIcon } from "lucide-react"
import { useState } from "react"
import { scrollStop } from "@/components/ui/scroll-stop"
import "./launch-prompt.css"

/**
 * The one prompt a person copies into an agent outside the App: read-only, selectable and scrollable.
 * Files attached to it are saved on this computer when it is copied, and the prompt then names each path.
 * `inline`: the prompt and its Copy button share one box, with no label or hint (every In my own agent,
 * through `TerminalHandoff`, which says the rest in one line).
 */
export function LaunchPrompt({
  prompt,
  files = 0,
  empty = false,
  disabled = false,
  testId = "launch-prompt",
  onCopy,
  copied = false,
  copying = false,
  hint = "Paste into your coding agent. Questions and approval happen there.",
  inline = false,
  action,
  copyName = "Copy this prompt",
  region = "Prompt for your agent",
  copyTestId,
}: {
  prompt: string
  /** How many files wait to be saved on this computer. */
  files?: number
  /** The request is not written yet: the prompt shows a placeholder. */
  empty?: boolean
  /** Copy is not possible yet (no project, an unfinished choice). */
  disabled?: boolean
  testId?: string
  onCopy?: () => void
  copied?: boolean
  copying?: boolean
  hint?: string
  inline?: boolean
  /** The button's own words when it does more than copy ("Approve and copy"). */
  action?: string
  /** The Copy button's accessible name; its visible word stays "Copy". */
  copyName?: string
  region?: string
  /** The Copy button's test id, for a surface whose one Copy control tests already name. */
  copyTestId?: string
}) {
  const copy = onCopy ? (
    <button
      type="button"
      className={inline ? "q-btn sm primary" : "q-btn sm"}
      data-testid={copyTestId}
      aria-label={action ? undefined : copyName}
      disabled={empty || disabled || copying}
      onClick={onCopy}
    >
      {copied ? (
        <CheckIcon size={13} aria-hidden="true" />
      ) : (
        <CopyIcon size={13} aria-hidden="true" />
      )}
      {copying ? "Preparing…" : copied ? "Copied" : (action ?? "Copy")}
    </button>
  ) : null
  const body = (
    <section
      className="q-launch-prompt-body"
      data-empty={empty}
      ref={scrollStop}
      aria-label={region}
    >
      <pre>
        <code data-testid={testId}>{prompt}</code>
      </pre>
    </section>
  )
  if (inline)
    return (
      <div className="q-launch-prompt q-launch-prompt-inline">
        {body}
        {copy}
      </div>
    )
  return (
    <div className="q-launch-prompt">
      <div className="q-launch-prompt-head">
        <span>Prompt for your agent</span>
        {copy}
        {files > 0 ? (
          <small>
            {files === 1 ? "The file is" : `${files} files are`} saved on this computer when you
            copy
          </small>
        ) : null}
      </div>
      {body}
      <p className="q-lands-note">{hint}</p>
    </div>
  )
}

const PASTE = "Paste into any agent, or ask in your own words."

/**
 * Every In my own agent in the App reads the same (Max, 4 November 2026): one prompt box with its Copy
 * button, the folder the agent works in as a chip (its full path on hover; a click copies it) and one
 * muted line. New task, Start the build (also from the Plan's approval), New artifact and Run it in my
 * own agent all use it.
 */
export function TerminalHandoff({
  folder,
  folderLabel = "folder",
  onCopyFolder,
  line = PASTE,
  files = 0,
  testId,
  ...prompt
}: Omit<Parameters<typeof LaunchPrompt>[0], "inline" | "hint" | "testId"> & {
  /** The folder the agent should open; absent where none is known yet. */
  folder?: string | null
  /** What the folder is, in the chip's copy name ("Copy the artifact folder path"). */
  folderLabel?: string
  /** Copies the folder's path; the clipboard is used directly when absent. */
  onCopyFolder?: (path: string) => Promise<boolean>
  line?: string
  testId?: string
}) {
  const [pathCopied, setPathCopied] = useState(false)
  const copyFolder = async () => {
    if (!folder) return
    const accepted = onCopyFolder
      ? await onCopyFolder(folder).catch(() => false)
      : await navigator.clipboard.writeText(folder).then(
          () => true,
          () => false,
        )
    setPathCopied(accepted !== false)
  }
  const name = folder?.split(/[\\/]/).filter(Boolean).at(-1) ?? folder
  const saved =
    files > 0
      ? ` ${files === 1 ? "1 file is" : `${files} files are`} saved here when you copy.`
      : ""
  return (
    <div className="q-terminal-handoff" data-testid="terminal-handoff">
      <LaunchPrompt {...prompt} files={files} inline testId={testId} />
      <p className="q-terminal-handoff-meta">
        {folder ? (
          <button
            type="button"
            className="q-terminal-handoff-folder"
            title={folder}
            aria-label={`Copy the ${folderLabel} path`}
            data-testid="handoff-path"
            data-path={folder}
            onClick={() => void copyFolder()}
          >
            {pathCopied ? (
              <CheckIcon size={13} aria-hidden="true" />
            ) : (
              <FolderIcon size={13} aria-hidden="true" />
            )}
            <span>{name}</span>
          </button>
        ) : null}
        {prompt.copied ? (
          <span role="status">Copied. Paste the request into your agent.</span>
        ) : (
          <span>
            {line}
            {saved}
          </span>
        )}
      </p>
    </div>
  )
}
