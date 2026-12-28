import { cn } from "cn"
import {
  CircleAlertIcon,
  CopyPlusIcon,
  FileIcon,
  SendHorizontalIcon,
  StampIcon,
} from "lucide-react"
import { type ClipboardEvent, type ReactNode, useRef, useState } from "react"
import { CanvasDraftChips } from "../agent-window/conversation/CanvasDraftChips.tsx"
import type { MessageDraft } from "../agent-window/conversation/context-draft.ts"
import { PermissionsOff } from "../run/PermissionsOff.tsx"
import { Segmented } from "../Segmented.tsx"
import type { ArtifactStart } from "./agent-start.ts"
import { FieldHead } from "./QuickAskHead.tsx"
import { boundsOf, Chips, type Failed, MarkOverlays, place } from "./QuickAskParts.tsx"
import { FieldTools } from "./QuickAskTools.tsx"
import type { NoteField, QuickAskMark } from "./store.ts"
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

type When = "decision" | "now"
const WHEN: { id: When; label: string; icon: ReactNode; hint: string }[] = [
  {
    id: "decision",
    label: "With your decision",
    icon: <StampIcon />,
    hint: "Kept as a comment; the agent gets it when you decide",
  },
  { id: "now", label: "Ask now", icon: <SendHorizontalIcon />, hint: "The agent gets it at once" },
]

function placeholderFor(mark: QuickAskMark): string {
  if (mark.note) return "What should change here?"
  if (mark.kind === "code") return "What needs to change here?"
  return mark.path ? "Describe a change or ask…" : "What should change?"
}

function failedWords(failed: Failed, keeps: boolean, agentName: string): string {
  if (keeps) return `The comment was not saved. ${failed.reason}`
  return `${agentName} did not get it. Your words and files are kept.`
}

const WORDS_ONLY = "A comment holds words only. Remove the file, or ask now."

/** When the words go, and where the change does, wherever the place leaves a choice. */
function Choices({
  mark,
  when,
  onWhen,
  composer,
}: {
  mark: QuickAskMark
  when: When
  onWhen: (when: When) => void
  composer: Pick<ReturnType<typeof useFieldComposer>, "target" | "setTarget">
}) {
  return (
    <>
      {mark.now ? (
        <Segmented
          size="sm"
          label="When the agent gets it"
          value={when}
          options={WHEN}
          onChange={onWhen}
        />
      ) : null}
      {mark.onVariation ? (
        <Segmented
          size="sm"
          label="Where the change goes"
          value={composer.target}
          options={CHANGE_TARGETS}
          onChange={composer.setTarget}
        />
      ) : null}
    </>
  )
}

/** What the field says went wrong; files picked for Ask now do not vanish with a change of mind. */
function troubleOf({
  problem,
  wordsOnly,
  failed,
  keeps,
  agentName,
}: {
  problem: string | undefined
  wordsOnly: boolean
  failed: Failed | null
  keeps: boolean
  agentName: string
}): string | null {
  if (problem !== undefined) return problem
  if (wordsOnly) return WORDS_ONLY
  return failed ? failedWords(failed, keeps, agentName) : null
}

/** What the field is called: a comment that stays, or a message to the agent. */
function namesOf(
  mark: QuickAskMark,
  note: NoteField | undefined,
  keeps: boolean,
  agentName: string,
) {
  const comment = keeps || note !== undefined
  return {
    dialog: comment ? `Comment on ${mark.place}` : `Ask ${agentName} about ${mark.place}`,
    words: comment ? "Your comment" : `Message for ${agentName}`,
    keys: `${note ? "Enter adds the comment" : "Enter sends"} · Shift+Enter adds a line`,
  }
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
  /** `now`: at once, though the place keeps comments for the decision. */
  onSend: (draft: MessageDraft, now: boolean) => void
}) {
  const [when, setWhen] = useState<When>(failed?.now ? "now" : "decision")
  const now = mark.now !== undefined && when === "now"
  const keeps = mark.keep !== undefined && !now
  const note = now ? undefined : mark.note
  /** What waits with the page holds words only: no file can be put with it. */
  const bare = keeps || note?.wordsOnly === true
  const composer = useFieldComposer(mark, failed, (draft) => onSend(draft, now), note)
  const { text, setText, files, fresh, problem, busy, add, remove, send, canvas, setCanvas } =
    composer
  const [height, setHeight] = useState(200)
  const field = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const { over, onDragOver, onDragLeave, onDrop } = useFileDrop(pop, bare ? () => undefined : add)
  const giveFocusBack = useFieldFocus(field, mark)
  useFieldAutosize({ field, pop, text, setHeight })
  const close = () => {
    onClose()
    giveFocusBack()
  }
  useEscapeClose(pop, close)
  const paste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const list = Array.from(event.clipboardData?.files ?? [])
    if (!list.length || bare) return
    event.preventDefault()
    add(list, true)
  }
  const wordsOnly = bare && files.length > 0
  const errorText = troubleOf({ problem, wordsOnly, failed, keeps, agentName })
  const said = namesOf(mark, note, keeps, agentName)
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
        aria-label={said.dialog}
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
            aria-label={said.words}
            title={said.keys}
            placeholder={placeholderFor(mark)}
            onChange={(event) => setText(event.target.value)}
            onPaste={paste}
            onKeyDown={(event) =>
              submitOnEnter(event, () => (wordsOnly ? Promise.resolve() : send()))
            }
          />
          <FieldTools
            picker={picker}
            field={field}
            where={where}
            agentName={agentName}
            start={start}
            busy={busy}
            failed={failed}
            keeps={keeps}
            asksWhen={mark.now !== undefined}
            note={note}
            bare={bare}
            canSend={!wordsOnly && canSendDraft(text, files.length, mark.prefill)}
            onAdd={add}
            onSend={() => void send()}
          />
        </div>
        <Choices mark={mark} when={when} onWhen={setWhen} composer={composer} />
        {start ? <PermissionsOff agent={start.choice.agent} permission={start.permission} /> : null}
      </div>
    </>
  )
}
