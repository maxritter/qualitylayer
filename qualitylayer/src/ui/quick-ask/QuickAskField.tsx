import {
  ArrowUpIcon,
  CircleAlertIcon,
  CopyPlusIcon,
  FileIcon,
  PaperclipIcon,
  RotateCcwIcon,
} from "lucide-react"
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { pickProblem } from "../../core/interaction-docs/attachment-rules.ts"
import { CanvasDraftChips } from "../agent-window/conversation/CanvasDraftChips.tsx"
import { contextualDraft, type MessageDraft } from "../agent-window/conversation/context-draft.ts"
import { PermissionsOff } from "../run/PermissionsOff.tsx"
import { Segmented } from "../Segmented.tsx"
import type { ArtifactStart } from "./agent-start.ts"
import { Destination, sendLabel } from "./QuickAskDestination.tsx"
import { FieldHead } from "./QuickAskHead.tsx"
import { boundsOf, Chips, type Failed, MarkOverlays, named, place } from "./QuickAskParts.tsx"
import { keepDraft, type QuickAskMark, takeDraft } from "./store.ts"

/** A place's field is as wide as the plan's bar, so short crumbs keep their words. */
const WIDE = 520

function useEscapeClose(close: () => void) {
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    const esc = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      // An open agent, model or effort menu closes first; the field stays.
      if (document.querySelector(".q-start-menu")) return
      event.preventDefault()
      event.stopPropagation()
      latest.current()
    }
    document.addEventListener("keydown", esc, true)
    return () => document.removeEventListener("keydown", esc, true)
  }, [])
}

function useFieldAutosize(args: {
  field: RefObject<HTMLTextAreaElement | null>
  pop: RefObject<HTMLDivElement | null>
  text: string
  setHeight: (height: number) => void
}) {
  const { field, pop, text, setHeight } = args
  // The field grows with the words, up to six lines; then it scrolls.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again for each change of the words
  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight + 2, 132)}px`
  }, [text])
  // Its whole height (places, files, a problem, the words) decides whether it fits below the places.
  useLayoutEffect(() => {
    const el = pop.current
    if (!el) return
    setHeight(el.offsetHeight || 200)
    if (typeof ResizeObserver === "undefined") return
    const watch = new ResizeObserver(() => setHeight(el.offsetHeight || 200))
    watch.observe(el)
    return () => watch.disconnect()
  }, [pop, setHeight])
}

function FieldTools({
  picker,
  field,
  where,
  agentName,
  start,
  busy,
  failed,
  canSend,
  keeps,
  onAdd,
  onSend,
}: {
  picker: RefObject<HTMLInputElement | null>
  field: RefObject<HTMLTextAreaElement | null>
  where: "conversation" | "terminal"
  agentName: string
  start: ArtifactStart | null
  busy: boolean
  failed: Failed | null
  canSend: boolean
  keeps: boolean
  onAdd: (files: readonly File[]) => void
  onSend: () => void
}) {
  return (
    <div className="qa-tools">
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          onAdd(Array.from(event.target.files ?? []))
          event.target.value = ""
          field.current?.focus()
        }}
      />
      {keeps ? null : (
        <button
          type="button"
          className="cv-attach qa-attach"
          aria-label="Attach files"
          title="Attach · paste or drop"
          disabled={busy}
          onClick={() => picker.current?.click()}
        >
          <PaperclipIcon size={14} aria-hidden="true" />
        </button>
      )}
      <Destination where={where} agentName={agentName} start={start} busy={busy} keeps={keeps} />
      <button
        type="button"
        className="q-btn primary sm qa-send"
        disabled={busy || !canSend}
        aria-label={sendLabel(failed !== null, start !== null, agentName, keeps)}
        title={failed ? "Try again" : "Send · Enter"}
        onClick={onSend}
      >
        {failed ? (
          <>
            <RotateCcwIcon size={13} aria-hidden="true" />
            Try again
          </>
        ) : (
          <ArrowUpIcon size={14} aria-hidden="true" />
        )}
      </button>
    </div>
  )
}

/** Words closed without sending come back with the next mark; a prefill ("Add a state: ") wins. */
function openingDraft(mark: QuickAskMark, failed: Failed | null) {
  if (failed) return { text: failed.text, canvas: failed.canvas, files: failed.files }
  const kept = mark.prefill ? null : takeDraft()
  return {
    text: mark.prefill ?? kept?.text ?? "",
    canvas: mark.canvas,
    files: kept?.files ?? [],
  }
}

/** The files a message carries; a pick that breaks the rules is refused whole, with its reason. */
function useFieldFiles(
  opening: readonly File[],
  setProblem: (problem: string | undefined) => void,
) {
  const [files, setFiles] = useState(opening)
  const [fresh, setFresh] = useState(0)
  const pasted = useRef(0)

  const add = (picked: readonly File[], fromPaste = false) => {
    if (!picked.length) return
    const added = named(picked, fromPaste, pasted.current)
    if (fromPaste) pasted.current += added.filter((file) => file.type.startsWith("image/")).length
    const next = [...files, ...added]
    const why = pickProblem(next, { allowAnyType: true })?.replace("to a comment", "to a message")
    setProblem(why ?? undefined)
    if (why) return
    setFiles(next)
    setFresh(added.length)
  }

  const remove = (index: number) => {
    setFresh(0)
    setFiles((before) => before.filter((_, at) => at !== index))
  }

  return { files, fresh, add, remove }
}

type ChangeTarget = "page" | "variation"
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
/** Said with the words, so the agent and the conversation both show what was asked for. */
const AS_VARIATION = "Make this a variation beside the page. Leave the page as it is."

function useFieldComposer(
  mark: QuickAskMark,
  failed: Failed | null,
  onSend: (draft: MessageDraft) => void,
) {
  const [opening] = useState(() => openingDraft(mark, failed))
  const [text, setText] = useState(opening.text)
  const [canvas, setCanvas] = useState(opening.canvas)
  const [problem, setProblem] = useState<string>()
  const { files, fresh, add, remove } = useFieldFiles(opening.files, setProblem)
  // An untouched prefill keeps nothing; words cleared by hand clear what was kept.
  useEffect(() => {
    if (mark.prefill && text.trim() === mark.prefill.trim() && !files.length) return
    keepDraft(text, files)
  }, [text, files, mark.prefill])
  const [busy, setBusy] = useState(false)
  const [target, setTarget] = useState<ChangeTarget>("page")

  const send = async () => {
    const words = text.trim()
    if (!canSendDraft(text, files.length, mark.prefill) || busy) return
    setBusy(true)
    setProblem(undefined)
    try {
      const context = await mark.context()
      onSend({
        ...contextualDraft({ ...context, ...(mark.canvas ? { canvas } : {}) }),
        text: target === "variation" ? `${words}\n\n${AS_VARIATION}` : words,
        files: [...files],
      })
      if (target === "variation") mark.onVariation?.()
    } catch (cause) {
      setBusy(false)
      setProblem(cause instanceof Error ? cause.message : "The marked place could not be read.")
    }
  }

  return {
    text,
    setText,
    files,
    fresh,
    problem,
    busy,
    add,
    remove,
    send,
    canvas,
    setCanvas,
    target,
    setTarget,
  }
}

/** Words worth sending: more than the prefill alone, or a file. */
export function canSendDraft(text: string, files: number, prefill?: string): boolean {
  const words = text.trim()
  return files > 0 || (words !== "" && words !== (prefill ?? "").trim())
}

function useFileDrop(pop: RefObject<HTMLDivElement | null>, add: (files: readonly File[]) => void) {
  const [over, setOver] = useState(false)
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return
    event.preventDefault()
    setOver(true)
  }
  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!pop.current?.contains(event.relatedTarget as Node | null)) setOver(false)
  }
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setOver(false)
    add(Array.from(event.dataTransfer.files))
  }
  return { over, onDragOver, onDragLeave, onDrop }
}

function submitOnEnter(event: ReactKeyboardEvent<HTMLTextAreaElement>, send: () => Promise<void>) {
  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return
  event.preventDefault()
  if (!event.repeat) void send()
}

/** Focus enters the field as it opens and goes back to where it came from as it closes. */
function useFieldFocus(field: RefObject<HTMLTextAreaElement | null>, mark: QuickAskMark) {
  const returnTo = useRef<Element | null>(null)
  const giveBack = () => {
    const back = returnTo.current
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true })
  }
  useEffect(() => {
    returnTo.current = document.activeElement
    field.current?.focus({ preventScroll: true })
  }, [field])
  // Another place chosen under an open field (Shift-click, a wider part) brings the words back to focus.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the place is what moves the focus
  useEffect(() => {
    if (mark.path) field.current?.focus({ preventScroll: true })
  }, [mark.path, mark.others?.length])
  // Closed from elsewhere (Escape in the page, the last place removed): focus still goes back, never
  // to the page's body.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the unmount gives the focus back
  useEffect(
    () => () => {
      const active = document.activeElement
      if (active && active !== document.body && active.isConnected) return
      giveBack()
    },
    [],
  )
  return giveBack
}

function placeholderFor(mark: QuickAskMark): string {
  if (mark.kind === "code") return "What needs to change here?"
  return mark.path ? "Describe a change or ask…" : "What should change?"
}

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
  const errorText =
    problem ??
    (failed
      ? mark.keep
        ? `The comment was not saved. ${failed.reason}`
        : `${agentName} did not get it. Your words and files are kept.`
      : null)
  const wide = Boolean(mark.path?.length)
  const popClass = `qa-pop${wide ? " wide" : ""}${over ? " drop" : ""}${failed ? " failed" : ""}${window.innerWidth <= 640 ? " sheet" : ""}`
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
