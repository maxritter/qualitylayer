import { XIcon } from "lucide-react"
import type { Pending } from "./awaiting.ts"
import type { MessageDraft } from "./context-draft.ts"
import { type Held, heldLabel } from "./queue.ts"

function QueuedMessagesList({
  pending,
  held,
  sendable,
  menuOpen,
  locked,
  onInterruptAndSend,
  onRemoveHeld,
}: {
  pending: readonly Pending[]
  held: readonly Held[]
  sendable: { ok: true } | { ok: false; why: string }
  /** A menu in the terminal holds the messages. */
  menuOpen: boolean
  locked: boolean
  onInterruptAndSend(item: Held): void
  onRemoveHeld(item: Held): void
}) {
  if (pending.length === 0 && held.length === 0) return null
  return (
    <ul className="cv-queue" aria-label="Messages waiting to appear">
      {pending.map((item) => (
        <li key={`sent-${item.key}`}>
          <span className="cv-queue-tag">Awaiting agent</span>
          <span className="cv-queue-text">{item.text}</span>
        </li>
      ))}
      {held.map((item) => (
        <li key={`held-${item.key}`} data-held="true">
          <span className="cv-queue-tag">Queued</span>
          <span className="cv-queue-text">{heldLabel(item)}</span>
          {menuOpen ? (
            <span className="cv-queue-after">Sent when the menu closes</span>
          ) : sendable.ok ? (
            <button
              type="button"
              className="q-link"
              disabled={locked}
              onClick={() => onInterruptAndSend(item)}
            >
              Interrupt and send
            </button>
          ) : (
            <span className="cv-queue-after" title={sendable.why}>
              Sent after this turn
            </span>
          )}
          <button
            type="button"
            className="cv-queue-x"
            aria-label="Remove from queue"
            title={`Remove from queue · keeps the words ${item.recorded ? "where you wrote them" : "in the composer"}`}
            disabled={locked}
            onClick={() => onRemoveHeld(item)}
          >
            <XIcon size={14} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
}

function CommandConfirmCard({
  action,
  commandBusy,
  locked,
  working,
  onCancel,
  onConfirm,
}: {
  action: "compact" | "fresh"
  commandBusy: boolean
  locked: boolean
  working: boolean
  onCancel(): void
  onConfirm(): void
}) {
  const isFresh = action === "fresh"
  return (
    <section
      className="cv-command-confirm"
      aria-label={isFresh ? "Start fresh conversation" : "Compact conversation"}
    >
      <b>{isFresh ? "Start a fresh conversation?" : "Compact this conversation?"}</b>
      <p>
        {isFresh
          ? "A new agent conversation continues this task from its current step. The previous conversation stays available. Your draft and attachments move only after the new session is verified; if it fails, they stay here."
          : "The agent summarizes older messages. Its saved history stays available; compaction can use agent tokens."}
      </p>
      <div>
        <button type="button" className="q-btn sm" disabled={commandBusy} onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="q-btn primary sm"
          disabled={commandBusy || locked || working}
          onClick={onConfirm}
        >
          {isFresh ? "Start fresh" : "Compact"}
        </button>
      </div>
    </section>
  )
}

export function ComposerNotices(props: {
  answeringOverlay: boolean
  hasHeldContext: boolean
  pending: readonly Pending[]
  held: readonly Held[]
  sendable: { ok: true } | { ok: false; why: string }
  /** A menu in the terminal holds the messages. */
  menuOpen: boolean
  locked: boolean
  draftLimit?: boolean | undefined
  previousMessages: readonly MessageDraft[]
  switchDraft?: (() => void) | undefined
  commandNotice?: string | undefined
  commandConfirm?: "compact" | "fresh" | undefined
  commandBusy: boolean
  working: boolean
  problem?: string | undefined
  contextReady: boolean
  onInterruptAndSend(item: Held): void
  onRemoveHeld(item: Held): void
  onCancelCommand(): void
  onExecuteCommand(): void
}) {
  const showRegular = !props.answeringOverlay
  return (
    <>
      {props.answeringOverlay && props.hasHeldContext ? (
        <p className="cv-context-held" role="status">
          Context kept while you answer.
        </p>
      ) : null}
      {showRegular ? (
        <QueuedMessagesList
          pending={props.pending}
          held={props.held}
          sendable={props.sendable}
          menuOpen={props.menuOpen}
          locked={props.locked}
          onInterruptAndSend={props.onInterruptAndSend}
          onRemoveHeld={props.onRemoveHeld}
        />
      ) : null}
      {props.draftLimit ? (
        <p className="cv-problem" role="status">
          The draft limit is full. Your latest edit wasn’t added; existing text and files are kept.
          Send or remove another draft, then try again.
        </p>
      ) : null}
      {showRegular && props.previousMessages.length && props.switchDraft ? (
        <p className="cv-note">
          {props.previousMessages.length} previous draft
          {props.previousMessages.length === 1 ? "" : "s"} also kept.{" "}
          <button type="button" className="q-link" onClick={props.switchDraft}>
            Switch drafts
          </button>
        </p>
      ) : null}
      {props.commandNotice ? (
        <p className="cv-note" role="status">
          {props.commandNotice}
        </p>
      ) : null}
      {props.commandConfirm ? (
        <CommandConfirmCard
          action={props.commandConfirm}
          commandBusy={props.commandBusy}
          locked={props.locked}
          working={props.working}
          onCancel={props.onCancelCommand}
          onConfirm={props.onExecuteCommand}
        />
      ) : null}
      {props.problem ? (
        <p className="cv-problem" role="alert">
          {props.problem}
        </p>
      ) : null}
      {!props.contextReady && showRegular ? (
        <p className="cv-problem" role="alert">
          This context belongs to another workspace. Remove it or reopen its task before sending.
        </p>
      ) : null}
    </>
  )
}
