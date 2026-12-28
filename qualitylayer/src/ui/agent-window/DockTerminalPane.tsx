import { CircleAlertIcon } from "lucide-react"
import type { RefObject } from "react"
import { useScrollStop } from "@/components/ui/scroll-stop"
import type { ViewerState } from "../../core/run/protocol.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { type ScopedTerminalReceipt, TerminalReceipt } from "../quick-ask/TerminalReceipt.tsx"
import type { RunAction, RunWindow } from "../run-context.tsx"
import {
  isStartFreshAllowed,
  shellTab,
  shouldOmitFreshCwd,
  shouldShowWorkflowHandoffAlert,
} from "./dock-helpers.ts"
import { SendRequest } from "./send-request.tsx"
import type { PresentationState } from "./view.ts"

function WorkflowHandoffAlert({
  run,
  busy,
  viewer,
  hasHandoff,
  onRetryHandoff,
  onShowTerminal,
}: {
  run: RunWindow
  busy: RunAction | undefined
  viewer: ViewerState | undefined
  hasHandoff: boolean
  onRetryHandoff(): void
  onShowTerminal(): void
}) {
  const handoff = run.workflowHandoff
  if (!handoff) return null
  const viewerReady = Boolean(viewer?.controller && viewer.canType && viewer.pickerProof)
  const retryDisabled = Boolean(busy) || !viewerReady || !hasHandoff
  return (
    <div className="q-run-strip q-run-error" role="alert">
      <span>
        {handoff.status === "uncertain"
          ? "The Plan request has not been confirmed. Inspect Terminal before sending anything again."
          : "The Plan is ready, but its request was not sent. Take control of this same agent window, then retry."}
      </span>
      {handoff.status === "pending" ? (
        <button
          type="button"
          className="q-btn sm"
          disabled={retryDisabled}
          onClick={onRetryHandoff}
        >
          Retry Plan request
        </button>
      ) : (
        <button type="button" className="q-btn sm" onClick={onShowTerminal}>
          Inspect Terminal
        </button>
      )}
    </div>
  )
}

function EndedRunPanel({
  run,
  busy,
  onResume,
  onStartFresh,
}: {
  run: RunWindow
  busy: RunAction | undefined
  onResume(mode: "continue" | "open"): void
  onStartFresh(omitCwd: boolean): void
}) {
  const resumable = run.agent !== "other" && Boolean(run.nativeSession && run.canResume)
  const fallbackNote = shellTab(run)
    ? "Open another shell in this project to continue."
    : run.agent === "other"
      ? "Start this agent again from New task."
      : "The native session is gone or cannot be resumed here. Start a fresh run from the task."
  return (
    <div className="q-run-ended">
      <p>Session ended. The work in your checkout is kept.</p>
      {resumable ? (
        <div className="q-run-ended-actions">
          <button
            type="button"
            className="q-btn sm primary"
            disabled={!!busy}
            onClick={() => onResume("continue")}
          >
            Continue here
          </button>
          <button
            type="button"
            className="q-btn quiet sm"
            disabled={!!busy}
            onClick={() => onResume("open")}
          >
            Open the conversation
          </button>
        </div>
      ) : (
        <>
          <p>{fallbackNote}</p>
          {isStartFreshAllowed(run) ? (
            <button
              type="button"
              className="q-btn sm"
              onClick={() => onStartFresh(shouldOmitFreshCwd(run.purpose))}
            >
              {shellTab(run) ? "Open a new shell" : "Start a fresh run"}
            </button>
          ) : null}
        </>
      )}
      {run.resumeLine ? (
        <Disclosure head="Continue in my terminal">
          <code>{run.resumeLine}</code>
        </Disclosure>
      ) : null}
    </div>
  )
}

function TerminalStatusStrip({
  conversationShown,
  active,
  attention,
  firstTurnStarted,
  startupPrompt,
  state,
}: {
  conversationShown: boolean
  active: boolean
  attention: RunWindow["attention"]
  firstTurnStarted: boolean
  startupPrompt: RunWindow["startupPrompt"]
  state: string
}) {
  if (conversationShown || !active) return null
  if (attention === "waiting") {
    return (
      <p className="q-run-strip amber" role="status">
        <CircleAlertIcon size={14} aria-hidden="true" />
        {state}
      </p>
    )
  }
  return !firstTurnStarted && !startupPrompt ? <p className="q-run-strip">{state}</p> : null
}

export function DockTerminalPane(props: {
  run: RunWindow
  label: string
  root: RefObject<HTMLElement | null>
  conversationShown: boolean
  presentation: PresentationState
  error?: string | undefined
  terminalReceipt?: ScopedTerminalReceipt | undefined
  active: boolean
  readOnly: boolean
  watching: boolean
  phone: boolean
  attention: RunWindow["attention"]
  firstTurnStarted: boolean
  state: string
  viewer: ViewerState | undefined
  busy: RunAction | undefined
  canContinue: boolean
  hasHandoff: boolean
  onFocusTerminal(): void
  onTakeControl(): void
  onRetryHandoff(): void
  onShowTerminal(): void
  onSendRequest(): Promise<void>
  onResume(mode: "continue" | "open"): void
  onStartFresh(omitCwd: boolean): void
}) {
  const { run, label, conversationShown, active, readOnly, watching } = props
  // A window that shows another window's size can be larger than its pane, which then scrolls.
  const surface = useScrollStop(props.root)
  const showLoading =
    props.presentation !== "ready" && props.presentation !== "failed" && !props.error
  const canTakeControl = watching && active && !readOnly
  const showTakeControl =
    canTakeControl && !conversationShown && Boolean(props.viewer?.canTakeControl)
  const showHandoff = shouldShowWorkflowHandoffAlert(run, active, readOnly)
  const showOtherRequest = active && !readOnly && run.agent === "other" && Boolean(run.request)
  const showEnded = !active && !readOnly && !(conversationShown && props.canContinue)
  return (
    <>
      <div className="q-run-terminal-frame" hidden={conversationShown}>
        {showLoading ? (
          <div className="q-run-loading" role="status">
            <span className="q-run-loading-mark" aria-hidden="true" />
            <div>
              <strong>
                {props.presentation === "restoring" ? "Restoring" : "Connecting to"} {label}
              </strong>
              <p>
                {props.presentation === "restoring"
                  ? "Loading this session’s output…"
                  : "Restoring this session’s output…"}
              </p>
            </div>
          </div>
        ) : null}
        <section
          className="q-run-terminal"
          ref={surface}
          aria-label={`${label}'s output`}
          data-terminal-surface=""
          onPointerDown={() => {
            if (!watching && !props.phone && active) props.onFocusTerminal()
          }}
          onPointerUp={(event) => {
            if (event.target === event.currentTarget && !watching && !props.phone && active)
              props.onFocusTerminal()
          }}
        />
      </div>
      {!conversationShown ? <TerminalReceipt receipt={props.terminalReceipt} run={run} /> : null}
      {/* The Conversation view says all of this itself: its strip, its waiting card and its composer. */}
      <TerminalStatusStrip
        conversationShown={conversationShown}
        active={active}
        attention={props.attention}
        firstTurnStarted={props.firstTurnStarted}
        startupPrompt={run.startupPrompt}
        state={props.state}
      />
      {showTakeControl ? (
        <div className="q-run-strip q-run-watch">
          <button
            type="button"
            className="q-btn sm"
            disabled={!!props.busy}
            onClick={props.onTakeControl}
          >
            Take control
          </button>
        </div>
      ) : null}
      {showHandoff ? (
        <WorkflowHandoffAlert
          run={run}
          busy={props.busy}
          viewer={props.viewer}
          hasHandoff={props.hasHandoff}
          onRetryHandoff={props.onRetryHandoff}
          onShowTerminal={props.onShowTerminal}
        />
      ) : null}
      {showOtherRequest ? (
        <SendRequest
          sent={run.requestSent ?? false}
          disabled={watching || !!props.busy}
          send={props.onSendRequest}
        />
      ) : null}
      {showEnded ? (
        <EndedRunPanel
          run={run}
          busy={props.busy}
          onResume={props.onResume}
          onStartFresh={props.onStartFresh}
        />
      ) : null}
    </>
  )
}
