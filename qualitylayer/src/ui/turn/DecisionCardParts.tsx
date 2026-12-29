import { ArrowLeftIcon, ArrowRightIcon } from "lucide-react"
import type { KeyboardEvent } from "react"
import type { Item, ItemAnswer } from "../../core/items.ts"
import { clearDraft, draftFor } from "./drafts.ts"

const SEND_FAILED = "Couldn't send. Your answer and files are kept."

function isEditableOrModifiedKey(event: KeyboardEvent<HTMLElement>, locked: boolean): boolean {
  if (event.repeat || event.nativeEvent.isComposing || locked || event.defaultPrevented) {
    return true
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return true
  const target = event.target as HTMLElement
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
}

export function handleDecisionKeyDown({
  event,
  locked,
  options,
  onPrevious,
  onNext,
  onChoose,
}: {
  event: KeyboardEvent<HTMLElement>
  locked: boolean
  options: ItemAnswer["kind"][]
  onPrevious: () => void
  onNext: () => void
  onChoose: (kind: ItemAnswer["kind"]) => void
}) {
  if (isEditableOrModifiedKey(event, locked)) return
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault()
    ;(event.key === "ArrowLeft" ? onPrevious : onNext)()
    return
  }
  if (/^[1-9]$/.test(event.key)) {
    const kind = options[Number(event.key) - 1]
    if (kind) {
      event.preventDefault()
      onChoose(kind)
    }
  }
}

export async function deliverDecisionAnswer({
  draftKey,
  item,
  kind,
  words,
  files,
  onAnswer,
}: {
  draftKey: string
  item: Item
  kind: ItemAnswer["kind"]
  words: string
  files: File[]
  onAnswer: (item: Item, answer: ItemAnswer, files?: File[]) => boolean | Promise<boolean>
}): Promise<string | null> {
  const attempt = draftFor(draftKey)
  try {
    const saved = await onAnswer(
      item,
      { kind, ...(words ? { note: words } : {}), at: Date.now() },
      files,
    )
    if (saved !== true) return SEND_FAILED
    clearDraft(draftKey, attempt)
    return null
  } catch (cause) {
    return cause instanceof Error ? cause.message : SEND_FAILED
  }
}

export function DecisionHeader({
  context,
  many,
  index,
  total,
  locked,
  onPrevious,
  onNext,
}: {
  context: string
  many: boolean
  index: number
  total: number
  locked: boolean
  onPrevious: () => void
  onNext: () => void
}) {
  return (
    <header className="qbc-top">
      <span className="qbc-yt">
        <i aria-hidden="true" />
        Your turn
      </span>
      <span className="bq-t" data-testid={many ? "decision-place" : undefined}>
        {context}
      </span>
      {many ? (
        <span className="fq-gate">
          <button
            type="button"
            className="q-btn quiet icon sm"
            onClick={onPrevious}
            disabled={index === 0 || locked}
            aria-label="Previous decision"
            title="Previous decision"
          >
            <ArrowLeftIcon size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="q-btn quiet icon sm"
            onClick={onNext}
            disabled={index === total - 1 || locked}
            aria-label="Next decision"
            title="Next decision"
          >
            <ArrowRightIcon size={14} aria-hidden="true" />
          </button>
        </span>
      ) : null}
    </header>
  )
}
