import { BotMessageSquareIcon, XIcon } from "lucide-react"
import { useId, useRef, useState } from "react"
import type { CanvasRequest } from "../../../core/artifact/canvas-assignment-types.ts"
import { Disclosure } from "../../kit/Fold.tsx"
import { CanvasDraftChips } from "./CanvasDraftChips.tsx"
import type { ContextDraftTarget, ContextualRequest, MessageDraft } from "./context-draft.ts"
import { removeDraftContext, serializeMessageDraft } from "./context-draft.ts"
import { editPendingContextDraft, usePendingContextDraft } from "./context-draft-store.ts"
import type { RetainedDrafts } from "./draft-handoff.ts"
import "./context-draft.css"

/** The document's name as its step says it. */
function documentName(file: string): string {
  if (/01-plan|^plan$/i.test(file)) return "Plan"
  if (/03-verify|^verify$/i.test(file)) return "Verify"
  return file.replace(/\.(md|html)$/, "")
}

/** A code line under review, or a passage under its document's section. */
function passagePlace(request: ContextualRequest, file: string): string {
  if (request.section?.startsWith("line-"))
    return `Verify › Code line ${request.section.slice(5)} · ${file}`
  const section = (request.section ?? "Selected passage").replace(/-/g, " ")
  return `${documentName(file)} › ${section.charAt(0).toUpperCase()}${section.slice(1)}`
}

export function contextPlace(request: ContextualRequest): string {
  if (request.target.kind === "factory") return `Stage ${request.title}`
  const file = request.page.split(/[\\/]/).pop() ?? request.page
  // A place chosen with Feedback names itself ("Checkout › Button · Pay €29", "2 places").
  if (request.places && request.places.length > 1)
    return `${request.title} · ${request.places.length} places`
  if (request.mark === "artifact" && request.place) return request.place
  if (request.spot)
    return `${request.artifact?.title ?? file.replace(/\.html$/, "")} · the spot you picked`
  return passagePlace(request, file)
}

export function ContextDraftAttachment({
  context,
  onRemove,
  onCanvas,
}: {
  context: ContextualRequest
  onRemove?: () => void
  onCanvas?: (canvas: CanvasRequest) => void
}) {
  const metadata = useId()
  return (
    <>
      <fieldset className="cv-context" aria-label="Context attachment">
        <BotMessageSquareIcon size={15} aria-hidden="true" />
        <Disclosure
          summaryProps={{ "aria-controls": metadata }}
          head={
            <>
              <span className="cv-context-place">{contextPlace(context)}</span>
              <q>{context.quote}</q>
            </>
          }
        >
          <pre id={metadata}>{JSON.stringify(context, null, 2)}</pre>
        </Disclosure>
        {onRemove ? (
          <button
            type="button"
            className="q-run-ib"
            aria-label="Remove context attachment"
            onClick={onRemove}
          >
            <XIcon size={13} aria-hidden="true" />
          </button>
        ) : null}
      </fieldset>
      {context.canvas && onCanvas ? (
        <CanvasDraftChips canvas={context.canvas} onChange={onCanvas} />
      ) : null}
    </>
  )
}

/** Terminal-only and absent sessions keep editable input locally until an explicit copy or native handoff. */
export function ContextDraftHandoff({
  target,
  onTerminal,
  unsupported = false,
}: {
  target: ContextDraftTarget
  onTerminal?: () => void
  unsupported?: boolean
}) {
  const entry = usePendingContextDraft(target)
  const input = useRef<HTMLTextAreaElement>(null)
  const field = useId()
  const { change, copy, problem, copied } = usePendingDraftActions(target, entry)
  if (!entry) return null
  return (
    <PendingContextEditor
      target={target}
      entry={entry}
      input={input}
      field={field}
      change={change}
      copy={copy}
      problem={problem}
      copied={copied}
      unsupported={unsupported}
      onTerminal={onTerminal}
    />
  )
}

function usePendingDraftActions(target: ContextDraftTarget, entry: RetainedDrafts | undefined) {
  const [problem, setProblem] = useState<string>()
  const [copied, setCopied] = useState(false)
  const current = useRef(entry?.current)
  current.current = entry?.current
  const change = (next: MessageDraft) => {
    if (!entry) return
    if (!editPendingContextDraft(target, { ...entry, current: next })) {
      setProblem("The draft limit is full. Your previous request and files are kept.")
      return
    }
    setProblem(undefined)
    setCopied(false)
  }
  const copy = async () => {
    if (!entry) return
    const draft = entry.current
    try {
      await navigator.clipboard.writeText(serializeMessageDraft(draft))
      if (current.current !== draft) return
      setCopied(true)
      setProblem(undefined)
    } catch {
      setProblem("The request could not be copied. Your text and context are kept; try again.")
    }
  }
  return { change, copy, problem, copied }
}

function PendingContextEditor({
  target,
  entry,
  input,
  field,
  change,
  copy,
  problem,
  copied,
  unsupported,
  onTerminal,
}: {
  target: ContextDraftTarget
  entry: RetainedDrafts
  input: React.RefObject<HTMLTextAreaElement | null>
  field: string
  change: (draft: MessageDraft) => void
  copy: () => Promise<void>
  problem?: string
  copied: boolean
  unsupported: boolean
  onTerminal?: () => void
}) {
  const draft = entry.current
  const context = draft.context
  return (
    <section className="cv-context-handoff" aria-label="Request for the agent">
      <h2>{unsupported ? "Continue in your agent’s terminal" : "Your request is ready"}</h2>
      <p>
        {unsupported
          ? "This agent does not accept messages from Conversation. Copy the request and paste it into its terminal."
          : "Your draft and attachments stay here while you start or reconnect an agent below."}
      </p>
      {context ? (
        <ContextDraftAttachment
          context={context}
          onCanvas={(canvas) => change({ ...draft, context: { ...context, canvas } })}
          onRemove={() => {
            change(removeDraftContext(draft))
            input.current?.focus()
          }}
        />
      ) : null}
      <label htmlFor={field}>Request for the agent</label>
      <textarea
        ref={input}
        id={field}
        rows={3}
        value={draft.text}
        onChange={(event) => change({ ...draft, text: event.target.value })}
      />
      {draft.files.length ? <p>{draft.files.map((file) => file.name).join(" · ")}</p> : null}
      <div className="cv-context-actions">
        <button
          type="button"
          className="q-btn sm"
          onClick={() => void copy()}
          disabled={!draft.text.trim() && !draft.context}
        >
          Copy request
        </button>
        {onTerminal ? (
          <button type="button" className="q-btn sm" onClick={onTerminal}>
            Open Terminal
          </button>
        ) : null}
      </div>
      {entry.previous.length ? (
        <p className="cv-note">
          {entry.previous.length} previous request{entry.previous.length === 1 ? "" : "s"} kept.{" "}
          <button
            type="button"
            className="q-link"
            onClick={() => {
              const [next, ...remaining] = entry.previous
              if (next)
                editPendingContextDraft(target, {
                  ...entry,
                  current: next,
                  previous: [...remaining, draft],
                })
            }}
          >
            Switch drafts
          </button>
        </p>
      ) : null}
      {copied ? (
        <p role="status">
          {draft.files.length
            ? "Request copied. Attach your selected files in the terminal."
            : "Request copied"}
        </p>
      ) : null}
      {problem ? <p role="alert">{problem}</p> : null}
    </section>
  )
}
