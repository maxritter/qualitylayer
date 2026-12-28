// The parts of New task that stand on their own: the request card, whose field grows with what is typed,
// a labelled row, the sessions New chat can resume, and the footer with the main button.

import {
  CopyIcon,
  HistoryIcon,
  ListChecksIcon,
  type LucideIcon,
  MessageSquareIcon,
  ScanEyeIcon,
  WalletIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { DialogTitle } from "@/components/ui/dialog"
import type { HistorySession } from "../core/agents/history-sessions.ts"
import { AgentMark } from "./kit/marks/index.ts"
import { messageCount, sessionAge } from "./new-task-state.ts"

/** The field grows to about eight lines, then scrolls. */
const FIELD_MAX = 186

/** The request leads the card: its question, the field, then what belongs to it (`children`). */
export function RequestField({
  id,
  label,
  value,
  placeholder,
  disabled,
  onChange,
  onFiles,
  onSubmit,
  focused = true,
  rows = 3,
  children,
}: {
  id: string
  label: string
  value: string
  placeholder: string
  disabled: boolean
  onChange: (text: string) => void
  /** Files pasted or dropped on the field. */
  onFiles: (files: File[]) => void
  /** ⌘ or Ctrl + Enter. */
  onSubmit: () => void
  /** Takes the focus as it opens; on a page it waits for a press. */
  focused?: boolean
  /** The lines it shows while empty. */
  rows?: number
  children: ReactNode
}) {
  const field = useRef<HTMLTextAreaElement | null>(null)
  // The height follows the text, to about eight lines, then the field scrolls.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the height follows the text
  useEffect(() => {
    const el = field.current
    if (el === null) return
    el.style.height = "auto"
    // While the text fits, the height is the window's to say (new-task.css).
    if (el.scrollHeight > el.clientHeight)
      el.style.height = `${Math.min(el.scrollHeight + 2, FIELD_MAX)}px`
  }, [value])
  useEffect(() => {
    if (focused) field.current?.focus()
  }, [focused])
  return (
    <div className="q-nt-ask">
      <label htmlFor={id}>{label}</label>
      <textarea
        ref={field}
        id={id}
        className="q-nt-in"
        rows={rows}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onPaste={(event) => {
          if (event.clipboardData.files.length) {
            event.preventDefault()
            onFiles([...event.clipboardData.files])
          }
        }}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault()
        }}
        onDrop={(event) => {
          if (event.dataTransfer.files.length) {
            event.preventDefault()
            onFiles([...event.dataTransfer.files])
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            onSubmit()
          }
        }}
        data-testid="new-task-field"
      />
      {children}
    </div>
  )
}

/** One row of the card: its mark and name in the shared label column, then the control. */
export function LaunchRow({
  icon: Icon,
  label,
  testId,
  children,
}: {
  icon: LucideIcon
  label: string
  testId?: string
  children: ReactNode
}) {
  return (
    <div className="q-nt-row" data-testid={testId}>
      <span className="q-nt-k">
        <Icon size={14} aria-hidden="true" />
        {label}
      </span>
      <div className="q-nt-v">{children}</div>
    </div>
  )
}

/** The dialog's title; its close button is the dialog's own, in the corner. */
export function NewTaskHeader({
  title,
  kind,
  back,
}: {
  title: string
  kind: "review" | "chat" | "task"
  /** Where the card came from, before its title. */
  back?: ReactNode
}) {
  const Icon = { task: ListChecksIcon, chat: MessageSquareIcon, review: ScanEyeIcon }[kind]
  return (
    <div className="q-nt-h">
      {back}
      <DialogTitle className="m-0 flex items-center gap-2 text-[18px] leading-tight font-semibold">
        <Icon size={16} aria-hidden="true" />
        {title}
      </DialogTitle>
    </div>
  )
}

/** Sessions shown before "All n sessions". */
const RESUME_SHOWN = 4

/**
 * New chat's foot: the sessions an agent already has in this project, started outside QualityLayer.
 * Choosing one resumes it as a Chat. Nothing is drawn until the read has answered.
 */
export function ResumeList({
  label,
  path,
  list,
  busy,
  disabled,
  onResume,
}: {
  /** The project's name. */
  label: string
  path: string
  list: { total: number; sessions: HistorySession[] } | null
  /** The id of the session being resumed; every row waits while one does. */
  busy: string | null
  /** The App cannot start a session now, or the card is starting one. */
  disabled: boolean
  onResume: (session: HistorySession) => void
}) {
  const [all, setAll] = useState(false)
  // Nothing is drawn until the read has answered, and an empty answer that is not the whole history
  // (the read stopped early) is no claim that there are none.
  if (list === null || (list.sessions.length === 0 && list.total > 0)) return null
  const shown = all ? list.sessions : list.sessions.slice(0, RESUME_SHOWN)
  const listed = list.sessions.length
  // What is listed is only what was read: when the history holds more, the link says it is the newest.
  const newestOnly = list.total > listed
  const range = newestOnly ? `Newest ${listed} of ${list.total}` : `All ${listed} sessions`
  return (
    <section className="q-nt-resume" aria-labelledby="q-nt-resume-h">
      <h3 id="q-nt-resume-h">
        <HistoryIcon className="q-nt-resume-icon" aria-hidden="true" />
        Or resume a session in {label}
      </h3>
      {shown.length > 0 ? (
        <ul>
          {shown.map((session) => (
            <li key={`${session.agent}:${session.id}`}>
              <button
                type="button"
                title={session.title}
                disabled={disabled || busy !== null}
                aria-busy={busy === session.id}
                data-testid="resume-session"
                onClick={() => onResume(session)}
              >
                <AgentMark agent={session.agent} size={14} />
                <span className="t">{session.title}</span>
                <span className="m">
                  {messageCount(session)} · {sessionAge(session.at)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="q-nt-resume-none">No earlier agent sessions in {path}.</p>
      )}
      {!all && listed > RESUME_SHOWN ? (
        <button type="button" className="q-nt-resume-all" onClick={() => setAll(true)}>
          {range}
        </button>
      ) : newestOnly ? (
        <p className="q-nt-resume-none">{range}</p>
      ) : null}
    </section>
  )
}

type Action = { blocked: boolean; busy: boolean; run: () => void }

/** The one reason something is stopped, and Start planning in the App (outside it, the prompt box copies). */
export function NewTaskFooter({
  emptyPrompt,
  reason,
  inApp,
  start,
  credits = null,
  startLabel = "Start planning",
}: {
  emptyPrompt: boolean
  reason: string | null
  inApp: boolean
  start: Action
  /** "Weekly limit used · running on credits (balance N)" when the chosen agent's limit is used up. */
  credits?: string | null
  startLabel?: string
}) {
  return (
    <div className="q-nt-go">
      {reason ? (
        <p className="q-nt-note" role="status" data-testid="new-task-note">
          {reason}
        </p>
      ) : null}
      {credits !== null ? (
        <p className="q-nt-note q-nt-credit" role="status" data-testid="new-task-credits">
          <WalletIcon className="size-3" aria-hidden="true" />
          {credits}
        </p>
      ) : null}
      {emptyPrompt ? (
        <button type="button" className="q-btn primary" data-testid="new-task-copy" disabled>
          <CopyIcon size={14} aria-hidden="true" /> Copy prompt
        </button>
      ) : null}
      {inApp ? (
        <button
          type="button"
          className="q-btn primary"
          disabled={start.blocked}
          onClick={start.run}
        >
          {start.busy ? "Starting…" : startLabel}
        </button>
      ) : null}
    </div>
  )
}
