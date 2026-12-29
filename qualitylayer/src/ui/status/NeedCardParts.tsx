import { HourglassIcon, LockIcon, TriangleAlertIcon } from "lucide-react"
import { KEY_REFUSED } from "../../core/need/key.ts"
import type { Need } from "../../core/need/need.ts"
import { InlineMarkdown } from "../reader/DocReader.tsx"

export const formatNeedClock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })

export function NeedCardLater({
  need,
  inline,
  review,
  onExpand,
}: {
  need: Need
  inline: string
  review: boolean
  onExpand: () => void
}) {
  return (
    <section
      className="q-need q-need-later"
      data-testid="need-card"
      data-state="later"
      data-need={need.for}
      aria-label={need.what}
      id={`need-${need.for}`}
    >
      <i className="q-m q-m-you" aria-hidden="true" />
      <span>
        <b>{need.what}</b>
        {review
          ? " remains unverified for your review"
          : ` waits for you; ${inline} builds on without it`}
        .
        {review
          ? " Your work and its evidence remain visible."
          : " It stays in the sidebar until you set it."}
      </span>
      <button
        type="button"
        className="q-btn quiet sm"
        data-testid="need-set-now"
        onClick={onExpand}
      >
        Set it now
      </button>
    </section>
  )
}

export function NeedCardBanner({
  need,
  agent,
  waiting,
  review,
}: {
  need: Need
  agent: string
  waiting: boolean
  review: boolean
}) {
  if (need.reopened !== null && need.state === "open") {
    return (
      <div className="q-need-wait" data-testid="need-reopened">
        <TriangleAlertIcon className="q-need-i" aria-hidden="true" />
        <b>{agent} did not find it</b>
        <span>{need.reopened.why}</span>
      </div>
    )
  }
  if (!waiting || review) return null
  return (
    <div className="q-need-wait" data-testid="need-waiting">
      <HourglassIcon className="q-need-i" aria-hidden="true" />
      <b>The build waits for this</b>
      <span>Waiting since {formatNeedClock(need.waiting ?? 0)}.</span>
    </div>
  )
}

export function NeedCardDetails({
  need,
  inline,
  compact,
  waiting,
  review,
}: {
  need: Need
  inline: string
  compact: boolean
  waiting: boolean
  review: boolean
}) {
  return (
    <>
      {need.why !== "" && !(compact && waiting) ? <p className="q-need-why">{need.why}</p> : null}
      {need.check !== null ? (
        <p className="q-need-check" data-testid="need-check">
          <span>Checked with</span> <code>{need.check}</code>
          <span>
            {review
              ? " · your note is saved; the agent must still check it"
              : ` · ${inline} checks it once you say it is set`}
          </span>
        </p>
      ) : null}
      {need.steps.length > 0 ? (
        <ol className="q-need-steps">
          {need.steps.map((step) => (
            <li key={step}>
              <InlineMarkdown text={step} />
            </li>
          ))}
        </ol>
      ) : null}
      {need.kind === "secret" ? (
        <div className="q-need-safe">
          <LockIcon className="q-need-i" aria-hidden="true" />
          Don't paste the key here. The App never takes secrets
          {compact ? "." : `; ${inline} reads it from your environment.`}
        </div>
      ) : null}
    </>
  )
}

export function NeedCardForm({
  need,
  inline,
  note,
  keyLike,
  sending,
  compact,
  evidence,
  onNote,
  onSend,
  onLater,
}: {
  need: Need
  inline: string
  note: string
  keyLike: boolean
  sending: boolean
  compact: boolean
  evidence: boolean
  onNote: (value: string) => void
  onSend: () => void
  onLater: () => void
}) {
  const disabled = keyLike || sending || (evidence && note.trim() === "")
  return (
    <>
      <form
        className="q-need-act"
        onSubmit={(event) => {
          event.preventDefault()
          onSend()
        }}
      >
        <input
          type="text"
          value={note}
          onChange={(event) => onNote(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              onSend()
            }
          }}
          placeholder={
            evidence
              ? "Paste relevant error lines or an evidence link"
              : `A note for ${inline}, not the key (optional)`
          }
          aria-label={evidence ? "Evidence or link" : `A note for ${inline}, not the key`}
          aria-invalid={keyLike}
          aria-describedby={keyLike ? `need-key-${need.for}` : undefined}
          autoComplete="off"
          spellCheck={false}
          data-testid="need-note"
        />
        <button type="submit" className="q-btn primary" disabled={disabled} data-testid="need-done">
          {evidence ? "Save evidence" : "It's set"}
          {compact ? null : <span className="q-need-kbd">⌘↵</span>}
        </button>
        {need.reopened === null ? (
          <button
            type="button"
            className="q-btn quiet"
            disabled={sending}
            data-testid="need-later"
            onClick={onLater}
          >
            Later
          </button>
        ) : null}
      </form>
      {keyLike ? (
        <p className="q-need-key" id={`need-key-${need.for}`} role="alert" data-testid="need-key">
          {KEY_REFUSED.replace(".env.local", need.place ?? ".env.local")}.
        </p>
      ) : null}
    </>
  )
}
