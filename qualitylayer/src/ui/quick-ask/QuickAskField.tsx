import { cn } from "cn"
import { CircleAlertIcon, CopyPlusIcon, FileIcon } from "lucide-react"
import { type ClipboardEvent, type ReactNode, useRef, useState } from "react"
import { CanvasDraftChips } from "../agent-window/conversation/CanvasDraftChips.tsx"
import type { MessageDraft } from "../agent-window/conversation/context-draft.ts"
import { PermissionsOff } from "../run/PermissionsOff.tsx"
import { Segmented } from "../Segmented.tsx"
import type { ArtifactStart } from "./agent-start.ts"
import { FieldHead } from "./QuickAskHead.tsx"
import { boundsOf, Chips, type Failed, MarkOverlays, place } from "./QuickAskParts.tsx"
import { FieldTools } from "./QuickAskTools.tsx"
import type { QuickAskMark } from "./store.ts"
import {
  submitOnEnter,
  useEscapeClose,
  useFieldAutosize,
  useFieldFocus,
  useFileDrop,
} from "./use-field-behavior.ts"
import { type ChangeTarget, canSendDraft, useFieldComposer } from "./use-field-composer.ts"

/** A place's field is as wide as the plan's bar, so short crumbs keep their words. */
const WIDE = 520
const CHANGE_TARGETS: { id: ChangeTarget; label: string; icon: ReactNode; hint: string }[] = [
  {
    id: "page",
    label: "Change this page",
    icon: <FileIcon />,
    hint: "The agent edits the page",
  },
  {
    id: "variation",
    label: "Try as a variation",
    icon: <CopyPlusIcon />,
    hint: "A second version beside the page; the page stays as it is",
  },
]

function placeholderFor(mark: QuickAskMark): string {
  if (mark.kind === "code") return "What needs to change here?"
  return mark.path ? "Describe a change or ask…" : "What should change?"
}

function failedWords(failed: Failed, mark: QuickAskMark, agentName: string): string {
  if (mark.keep) return `The comment was not saved. ${failed.reason}`
  return `${agentName} did not get it. Your words and files are kept.`
}

export { canSendDraft }

export function QuickAskField({
  mark,
  agentName,
  where,
  failed,
  start = null,
  onClose,
  onSend,
}: {
  mark: QuickAskMark
  agentName: string
  where: "conversation" | "terminal"
  failed: Failed | null
  /** No agent works on the artifact yet: the field picks one and Send starts it. */
  start?: ArtifactStart | null
  onClose: () => void
  onSend: (draft: MessageDraft) => void
}) {
  const composer = useFieldComposer(mark, failed, onSend)
  const { text, setText, files, fresh, problem, busy, add, remove, send, canvas, setCanvas } =
    composer
  const [height, setHeight] = useState(200)
  const field = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const { over, onDragOver, onDragLeave, onDrop } = useFileDrop(
    pop,
    mark.keep ? () => undefined : add,
  )
  const giveFocusBack = useFieldFocus(field, mark)
  useFieldAutosize({ field, pop, text, setHeight })
  const close = () => {
    onClose()
    giveFocusBack()
  }
  useEscapeClose(close)
  const paste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const list = Array.from(event.clipboardData?.files ?? [])
    if (!list.length || mark.keep) return
    event.preventDefault()
    add(list, true)
  }
  const errorText = problem ?? (failed ? failedWords(failed, mark, agentName) : null)
  const wide = Boolean(mark.path?.length)
  const popClass = cn(
    "qa-pop",
    wide && "wide",
    over && "drop",
    failed && "failed",
    window.innerWidth <= 640 && "sheet",
  )
  return (
    <>
      <MarkOverlays mark={mark} />
      <div
        ref={pop}
        className={popClass}
        role="dialog"
        aria-label={mark.keep ? `Comment on ${mark.place}` : `Ask ${agentName} about ${mark.place}`}
        data-testid="quick-ask"
        style={place(mark.at, height, wide ? WIDE : undefined, mark.avoid, boundsOf(mark))}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <FieldHead mark={mark} onClose={close} />
        {errorText ? (
          <p className="qa-error" role="alert" title={failed?.reason}>
            <CircleAlertIcon size={13} aria-hidden="true" />
            <span>{errorText}</span>
          </p>
        ) : null}
        <div className="qa-box">
          {canvas ? (
            <CanvasDraftChips canvas={canvas} disabled={busy} onChange={setCanvas} />
          ) : null}
          <Chips files={files} fresh={fresh} onRemove={remove} />
          <textarea
            ref={field}
            className="qa-text"
            rows={1}
            value={text}
            disabled={busy}
            aria-label={mark.keep ? "Your comment" : `Message for ${agentName}`}
            title="Enter sends · Shift+Enter adds a line"
            placeholder={placeholderFor(mark)}
            onChange={(event) => setText(event.target.value)}
            onPaste={paste}
            onKeyDown={(event) => submitOnEnter(event, send)}
          />
          <FieldTools
            picker={picker}
            field={field}
            where={where}
            agentName={agentName}
            start={start}
            busy={busy}
            failed={failed}
            keeps={mark.keep !== undefined}
            canSend={canSendDraft(text, files.length, mark.prefill)}
            onAdd={add}
            onSend={() => void send()}
          />
        </div>
        {mark.onVariation ? (
          <Segmented
            size="sm"
            label="Where the change goes"
            value={composer.target}
            options={CHANGE_TARGETS}
            onChange={composer.setTarget}
          />
        ) : null}
        {start ? <PermissionsOff agent={start.choice.agent} permission={start.permission} /> : null}
      </div>
    </>
  )
}
