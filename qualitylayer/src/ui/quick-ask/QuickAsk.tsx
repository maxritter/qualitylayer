// The quick field where the person marked (App Model: Ask agent where you mark): the place and a short
// quote, a box that grows as they write (up to six lines, then it scrolls), files from the paperclip, a
// paste or a drop, where it goes, and Send. Enter sends, Shift+Enter starts a new line. The message
// goes straight into the task's session; the field turns into a status at the same spot: Sending…,
// then in the conversation, typed into the terminal, or queued after the agent's step. When it does
// not arrive, the field comes back with the words and files kept and Try again. On an artifact no
// agent works on yet, the field picks the agent and Send starts it with the words.

import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { AGENT_NAMES } from "../../core/agents/ids.ts"
import type { MessageDraft } from "../agent-window/conversation/context-draft.ts"
import { useArtifactStart } from "./agent-start.ts"
import { type QuickAskResult, sendQuickAsk, useQuickAskWhere } from "./deliver.ts"
import { QuickAskField } from "./QuickAskField.tsx"
import { type Failed, type Landed, type Status, StatusLine } from "./QuickAskParts.tsx"
import {
  closeQuickAsk,
  closeQuickAskOn,
  dropDraft,
  type QuickAskMark,
  type SendOutcome,
  useQuickAskMark,
} from "./store.ts"
import "./quick-ask.css"

function deliveredAnnouncement(result: Landed, agentName: string): string {
  if (result.status === "kept") return "Comment added. It goes back with your decision"
  if (result.status === "queued") return `Queued for ${agentName}`
  if (result.status === "staged") return "Ready in the agent panel"
  return result.where === "terminal"
    ? `Typed into ${agentName}’s terminal`
    : `In ${agentName}’s conversation`
}

const notDelivered = (kept: boolean, agentName: string): string =>
  kept
    ? "The comment was not saved. Your words are kept."
    : `${agentName} did not get it. Your words and files are kept.`

/** What the place hears. A comment kept for the decision shows its own saved pin: no second one. */
const outcomeOf = ({ status }: Landed): SendOutcome =>
  status === "staged" || status === "kept" ? "staged" : "sent"

/**
 * Inside a dialog the field is drawn in the dialog (its focus stays there), whose own transform would
 * move every fixed box: this layer puts the viewport's corner back at its own, so the field's viewport
 * positions hold.
 */
function ViewportLayer({ children }: { children: ReactNode }) {
  const layer = useRef<HTMLDivElement>(null)
  const [shift, setShift] = useState({ x: 0, y: 0 })
  useLayoutEffect(() => {
    const el = layer.current
    if (!el) return
    const measure = () => {
      const at = el.getBoundingClientRect()
      if (Math.abs(at.left) > 0.5 || Math.abs(at.top) > 0.5)
        setShift((was) => ({ x: was.x - at.left, y: was.y - at.top }))
    }
    measure()
    window.addEventListener("resize", measure)
    return () => window.removeEventListener("resize", measure)
  })
  return (
    <div
      ref={layer}
      className="qa-layer"
      style={{ transform: `translate(${shift.x}px, ${shift.y}px)` }}
    >
      {children}
    </div>
  )
}

type ArtifactStart = ReturnType<typeof useArtifactStart>

/** The agent Send names: the one the field starts, or the session's. */
function startedAgentName(start: ArtifactStart, sessionAgent: string) {
  return start && start.choice.agent !== "other" ? AGENT_NAMES[start.choice.agent] : sessionAgent
}

/** Starts the chosen agent with the words, or sends them another way, or into the task's session. */
function deliverDraft(
  draft: MessageDraft,
  via: {
    task: string
    show?: () => void
    deliver?: (draft: MessageDraft) => Promise<QuickAskResult>
    start: ArtifactStart
    keep?: QuickAskMark["keep"]
    send?: QuickAskMark["send"]
  },
): Promise<QuickAskResult> {
  const own = via.keep ?? via.send
  if (own) return own(draft)
  if (via.start) return via.start.send(draft)
  if (via.deliver) return via.deliver(draft)
  return sendQuickAsk(via.task, draft, { show: via.show })
}

/** One field per selection; a failed send opens it afresh with the words kept. */
function fieldKey(open: QuickAskMark, failed: boolean) {
  return `${open.id ?? `${open.place}:${open.at.x}:${open.at.y}`}:${failed ? "again" : ""}`
}

/** The words on their way: the field steps aside, then says where they went or comes back with them. */
function useSending(
  via: Pick<Parameters<typeof deliverDraft>[1], "task" | "show" | "deliver" | "start">,
  agentName: string,
  mark: QuickAskMark | null,
) {
  const [status, setStatus] = useState<Status | null>(null)
  const [failed, setFailed] = useState<Failed | null>(null)
  const [sending, setSending] = useState<QuickAskMark | null>(null)
  const [announce, setAnnounce] = useState("")
  useEffect(() => {
    if (status?.kind !== "done") return
    const timer = setTimeout(() => setStatus(null), 6000)
    return () => clearTimeout(timer)
  }, [status])
  useEffect(() => {
    if (mark) setStatus(null)
  }, [mark])
  const send = async (from: QuickAskMark, draft: MessageDraft, now: boolean) => {
    const keep = now ? undefined : from.keep
    setFailed(null)
    setStatus({ kind: "sending", at: from.at })
    if (!keep) setAnnounce(`Sending to ${agentName}`)
    // The field steps aside while the words travel; its places stay chosen until they arrive, so a
    // failed send comes back with every place, crumb and + still working.
    setSending(from)
    from.onSending?.()
    const sendOwn = now ? from.now : from.send
    const result = await deliverDraft(draft, { ...via, keep, send: sendOwn })
    setSending(null)
    if (result.status === "failed") {
      from.onSettled?.("failed")
      setStatus(null)
      setAnnounce(notDelivered(keep !== undefined, agentName))
      setFailed({
        mark: from,
        text: draft.text,
        files: draft.files,
        reason: result.reason,
        now,
        canvas: draft.context?.canvas,
      })
      return
    }
    from.onSettled?.(outcomeOf(result))
    dropDraft()
    closeQuickAsk(from)
    // Staged words show in the agent panel that just opened: no second note over the page.
    setStatus(result.status === "staged" ? null : { kind: "done", at: from.at, result })
    setAnnounce(deliveredAnnouncement(result, agentName))
  }
  return { status, setStatus, failed, setFailed, sending, announce, send }
}

export function QuickAskHost({
  task,
  agentName: sessionAgent = "the agent",
  show,
  deliver,
  surface,
  container,
}: {
  task: string
  /** The session's agent, for "Send to Claude Code". */
  agentName?: string
  /** Reveals the task's session panel so its window can take the message. */
  show?: () => void
  /** Sends another way than into the task's session (an artifact's own agent). */
  deliver?: (draft: MessageDraft) => Promise<QuickAskResult>
  /** Draws only the fields opened for this layer; the page's host draws those without one. */
  surface?: string
  /** Where the layer's fields are drawn (inside its dialog); the document's body otherwise. */
  container?: HTMLElement | null
}) {
  const current = useQuickAskMark()
  const mark = current && current.surface === surface ? current : null
  const where = useQuickAskWhere(task)
  // No agent works on this artifact yet: the field picks one and Send starts it.
  const start = useArtifactStart(task, deliver, sessionAgent)
  const agentName = startedAgentName(start, sessionAgent)
  const { status, setStatus, failed, setFailed, sending, announce, send } = useSending(
    { task, show, deliver, start },
    agentName,
    mark,
  )
  // Another page or task: its field, its kept words and its places do not follow.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another task is what closes them
  useEffect(
    () => () => {
      dropDraft()
      closeQuickAskOn(surface)
    },
    [task],
  )
  const shown = failed?.mark ?? mark
  const open = shown && shown !== sending ? shown : null
  const drawn = (
    <>
      {open ? (
        <QuickAskField
          key={fieldKey(open, failed !== null)}
          mark={open}
          agentName={agentName}
          where={where}
          failed={failed}
          start={start}
          onClose={() => {
            setFailed(null)
            closeQuickAsk(open)
          }}
          onSend={(draft, now) => void send(open, draft, now)}
        />
      ) : null}
      {status ? (
        <StatusLine
          status={status}
          agentName={agentName}
          show={show}
          onOpen={() => setStatus(null)}
        />
      ) : null}
      <span className="qa-sr" role="status" aria-live="polite">
        {announce}
      </span>
    </>
  )
  // Drawn on the document's body, so it sits over the Review workspace and any page's stacking; a
  // layer's fields are drawn in its own container.
  if (container) return createPortal(<ViewportLayer>{drawn}</ViewportLayer>, container)
  return createPortal(drawn, document.body)
}
