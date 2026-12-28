import type { ViewerState } from "../../../core/run/protocol.ts"
import { Disclosure } from "../../kit/Fold.tsx"
import type { RunWindow } from "../../run-context.tsx"

function FreshRecoveryActions({
  viewer,
  busy,
  commandBusy,
  canFresh,
  hasCommand,
  onRetryFresh,
  onTakeControl,
  onShowTerminal,
}: {
  viewer: ViewerState | undefined
  busy: boolean
  commandBusy: boolean
  canFresh: boolean
  hasCommand: boolean
  onRetryFresh(): void
  onTakeControl(): void
  onShowTerminal(): void
}) {
  if (viewer?.controller) {
    return (
      <button
        type="button"
        className="q-btn primary sm"
        disabled={busy || commandBusy || !canFresh || !hasCommand}
        onClick={onRetryFresh}
      >
        {commandBusy ? "Starting fresh…" : "Retry fresh"}
      </button>
    )
  }
  if (viewer?.canTakeControl) {
    return (
      <button type="button" className="q-btn sm" disabled={busy} onClick={onTakeControl}>
        Take control to retry fresh
      </button>
    )
  }
  return (
    <button type="button" className="q-link" onClick={onShowTerminal}>
      Reconnect in Terminal
    </button>
  )
}

export function ComposerEnded({
  run,
  agentName,
  text,
  files,
  problem,
  busy,
  commandBusy,
  canResume,
  earlierTask,
  hasCommand,
  viewer,
  onResume,
  onRetryFresh,
  onTakeControl,
  onShowTerminal,
}: {
  run: RunWindow
  agentName: string
  text: string
  files: readonly File[]
  problem: string | undefined
  busy: boolean
  commandBusy: boolean
  canResume: boolean
  earlierTask: boolean
  hasCommand: boolean
  viewer: ViewerState | undefined
  onResume(): void
  onRetryFresh(): void
  onTakeControl(): void
  onShowTerminal(): void
}) {
  const freshPending = run.fresh?.generation === run.generation && run.fresh.state !== "started"
  return (
    <div className="cv-ended">
      {freshPending ? (
        <>
          <b>The fresh conversation is not ready</b>
          <p>
            The previous agent stopped safely. Its conversation, your draft and attachments are
            kept.
          </p>
          <Disclosure head="Kept draft">
            <p>{text || "No message text"}</p>
            {files.length ? <p>{files.map((file) => file.name).join(" · ")}</p> : null}
          </Disclosure>
          {problem ? <p role="alert">{problem}</p> : null}
          <p>Choose one way to continue. Nothing restarts automatically.</p>
          <button
            type="button"
            className="q-btn sm"
            disabled={busy || commandBusy || !canResume}
            onClick={onResume}
          >
            Continue previous
          </button>{" "}
          <FreshRecoveryActions
            viewer={viewer}
            busy={busy}
            commandBusy={commandBusy}
            canFresh={Boolean(run.canFresh)}
            hasCommand={hasCommand}
            onRetryFresh={onRetryFresh}
            onTakeControl={onTakeControl}
            onShowTerminal={onShowTerminal}
          />
        </>
      ) : (
        <>
          <p>{agentName} stopped. The conversation and the work so far are kept.</p>
          {canResume && !earlierTask ? (
            <button type="button" className="q-btn primary sm" disabled={busy} onClick={onResume}>
              Continue this task
            </button>
          ) : null}
        </>
      )}
    </div>
  )
}
