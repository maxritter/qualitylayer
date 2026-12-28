import { SquareTerminalIcon, XIcon } from "lucide-react"
import type { RefObject } from "react"
import { toast } from "sonner"
import type {
  ApprovalAnswer,
  ApprovalDecision,
  PendingApproval,
} from "../../../core/conversation/types.ts"
import { writeClipboardText } from "../../clipboard.ts"
import { WhoMark } from "../../kit/WhoMark.tsx"
import type { RunWindow } from "../../run-context.tsx"
import { Approval } from "./Approval.tsx"
import { EarlierButton } from "./Earlier.tsx"
import type { ChangedFiles } from "./fold.ts"
import type { LogContext } from "./Log.tsx"
import { LogView } from "./LogView.tsx"
import { type Block, type Loaded, RECORD_NAME } from "./model.ts"
import { type Opens, OpensContext } from "./Say.tsx"

export function DeliveryNotice({
  text,
  onTerminal,
  onDismiss,
}: {
  text: string
  onTerminal: () => void
  onDismiss: () => void
}) {
  async function copyText() {
    if (await writeClipboardText(text)) toast.success("Message copied")
    else toast.error("Select the message text to copy it.")
  }
  return (
    <section className="cv-delivery-notice" aria-label="Message delivery">
      <div className="cv-delivery-heading">
        <strong role="status">Delivery unconfirmed</strong>
        <button
          type="button"
          className="cv-queue-x"
          aria-label="Dismiss delivery notice"
          onClick={onDismiss}
        >
          <XIcon size={14} />
        </button>
      </div>
      <p>{text}</p>
      <div className="cv-delivery-actions">
        <button type="button" className="q-link" onClick={onTerminal}>
          Open Terminal
        </button>
        <button type="button" className="q-link" onClick={() => void copyText()}>
          Copy text
        </button>
      </div>
    </section>
  )
}

function LogHead({
  loaded,
  catchupLimited,
  failing,
  earlier,
  agentName,
  refresh,
}: {
  loaded: Loaded | undefined
  catchupLimited: boolean
  failing: boolean
  earlier: { count: number; failed: boolean; show(): void }
  agentName: string
  refresh(): void
}) {
  return (
    <>
      {loaded?.hasMore ? (
        <p className="cv-note" role="status">
          {catchupLimited ? (
            <>
              More conversation history is available.{" "}
              <button type="button" className="q-link" onClick={refresh}>
                Continue loading
              </button>
            </>
          ) : (
            "Loading conversation history…"
          )}
        </p>
      ) : null}
      {failing ? (
        <p className="cv-note" role="status">
          The conversation couldn’t be refreshed. Trying again.
        </p>
      ) : null}
      {earlier.count > 0 ? (
        <EarlierButton count={earlier.count} failed={earlier.failed} onShow={earlier.show} />
      ) : loaded?.truncated ? (
        <p className="cv-note">Earlier messages aren’t shown here. {agentName} still has them.</p>
      ) : null}
    </>
  )
}

function LogFoot({
  active,
  answer,
  asking,
  answers,
  showTerminalAsk,
  agentName,
  onAnswered,
  onShowTerminal,
}: {
  active: boolean
  answer?: (approval: PendingApproval, decision: ApprovalAnswer) => Promise<void>
  asking: readonly PendingApproval[]
  answers: readonly { id: string; text: string; at: number }[]
  showTerminalAsk: boolean
  agentName: string
  onAnswered(approval: PendingApproval, decision: ApprovalDecision): void
  onShowTerminal(): void
}) {
  return (
    <>
      {active && answer
        ? asking.map((approval) => (
            <Approval
              key={approval.id}
              approval={approval}
              agentName={agentName}
              answer={answer}
              onAnswered={onAnswered}
              onShowTerminal={onShowTerminal}
            />
          ))
        : null}
      {answers.map((done) => (
        <p className="cv-note" key={done.id}>
          {done.text}
        </p>
      ))}
      {/* A wait without a request to answer here (the agent’s own question) goes to its window. */}
      {showTerminalAsk ? (
        <section className="cv-ask" aria-label={`${agentName} is waiting for your answer`}>
          <div className="cv-ask-tag">
            <WhoMark who="you" />
            {agentName} is waiting for your answer
          </div>
          <div className="cv-ask-actions">
            <button type="button" className="q-btn primary sm" onClick={onShowTerminal}>
              <SquareTerminalIcon size={13} aria-hidden="true" />
              Answer in the terminal
            </button>
            <span>{agentName} shows this choice in its own window.</span>
          </div>
        </section>
      ) : null}
    </>
  )
}

export function ConversationLogBody(props: {
  loading: boolean
  unavailable: boolean
  run: RunWindow
  agentName: string
  opens: Opens
  log: RefObject<HTMLDivElement | null>
  follow: RefObject<boolean>
  blocks: Block[]
  ctx: LogContext
  live: boolean
  asking: readonly PendingApproval[]
  answers: readonly { id: string; text: string; at: number }[]
  changes: ReadonlyMap<string, ChangedFiles>
  loaded: Loaded | undefined
  catchupLimited: boolean
  failing: boolean
  earlier: { count: number; failed: boolean; show(): void }
  active: boolean
  answer?: (approval: PendingApproval, decision: ApprovalAnswer) => Promise<void>
  showTerminalAsk: boolean
  refresh(): void
  onAnswered(approval: PendingApproval, decision: ApprovalDecision): void
  onShowTerminal(): void
}) {
  if (props.loading) {
    return (
      <div className="cv-loading" role="status">
        <span className="agent-loading-mark q-run-loading-mark" aria-hidden="true" />
        <div>
          <b>Reading {props.agentName}’s conversation</b>
          <p>Messages appear as {props.agentName} saves them.</p>
        </div>
      </div>
    )
  }
  if (props.unavailable) {
    const record = props.run.agent === "other" ? "record" : RECORD_NAME[props.run.agent]
    return (
      <div className="cv-loading" role="status">
        <div>
          <b>This session’s conversation can’t be read here</b>
          <p>
            {props.agentName}’s {record} wasn’t found.{" "}
            <button type="button" className="q-link" onClick={props.onShowTerminal}>
              Show in terminal
            </button>
          </p>
        </div>
      </div>
    )
  }
  return (
    <OpensContext.Provider value={props.opens}>
      <LogView
        scroll={props.log}
        follow={props.follow}
        label={`${props.agentName} conversation`}
        blocks={props.blocks}
        ctx={props.ctx}
        live={props.live}
        asking={props.asking.length > 0}
        changes={props.changes}
        head={
          <LogHead
            loaded={props.loaded}
            catchupLimited={props.catchupLimited}
            failing={props.failing}
            earlier={props.earlier}
            agentName={props.agentName}
            refresh={props.refresh}
          />
        }
        empty={<p className="cv-note">Nothing has been said in this session yet.</p>}
        foot={
          <LogFoot
            active={props.active}
            answer={props.answer}
            asking={props.asking}
            answers={props.answers}
            showTerminalAsk={props.showTerminalAsk}
            agentName={props.agentName}
            onAnswered={props.onAnswered}
            onShowTerminal={props.onShowTerminal}
          />
        }
      />
    </OpensContext.Provider>
  )
}
