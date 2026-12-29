import { cn } from "cn"
import { CheckIcon } from "lucide-react"
import { useState } from "react"
import {
  type AnswerKind,
  answeredWhere,
  answerLabel,
  type Item,
  type ItemAnswer,
} from "../../core/items.ts"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import type { RowState } from "./ItemRow.tsx"
import { WhoMark } from "./WhoMark.tsx"

/** The first members of a group that show; the rest wait behind "Show N more". */
const SHOWN_MEMBERS = 4

const FIXED_RESULTS: Partial<Record<AnswerKind, string>> = {
  confirm: "Confirmed by you",
  record: "Recorded",
  agree: "Looks right",
  accept: "Accepted",
}

export const say = (kind: AnswerKind): ItemAnswer => ({ kind, at: Date.now() })

/** What a settled item of the final review says on its right: what was decided, in plain words. */
export function resultWord(item: Item): string | null {
  const kind = item.answer?.kind
  if (kind === undefined) return null
  const fixed = FIXED_RESULTS[kind]
  if (fixed !== undefined) return fixed
  if (kind === "fix") {
    const said = item.reply?.text
    return said === undefined ? "Fixed" : /^fixed/i.test(said) ? said : `Fixed · ${said}`
  }
  return answerLabel(kind, item.family, item.answers.labels)
}

export function Chosen({
  item,
  answer,
  onUndo,
}: {
  item: Item
  answer: ItemAnswer
  /** Missing once the answer was sent: nothing can be undone then. */
  onUndo?: () => void
}) {
  return (
    <>
      <span className="q-chosen" data-testid="chosen">
        <CheckIcon className="size-3" aria-hidden="true" />
        {answerLabel(answer.kind, item.family, item.answers.labels)}
      </span>
      {onUndo !== undefined ? (
        <button type="button" className="q-link" onClick={onUndo}>
          Undo
        </button>
      ) : null}
    </>
  )
}

/** Done means, every point in full: its number, the outcome and how it shows. */
export function Points({ item }: { item: Item }) {
  return (
    <div className="q-points" data-testid="points">
      {(item.children ?? []).map((point, index) => (
        <div className="q-point" key={point.id} data-member={point.id}>
          <span className="no">{index + 1}</span>
          <span className="t">
            <InlineMarkdown text={point.what} />
          </span>
          {point.why !== undefined ? (
            <span className="d">
              <InlineMarkdown text={point.why} />
            </span>
          ) : null}
        </div>
      ))}
    </div>
  )
}

/** The members of a group: each with its own link answer, the first few shown. */
export function Members({
  item,
  childAnswers,
  onAnswer,
}: {
  item: Item
  childAnswers: Readonly<Record<string, ItemAnswer>>
  onAnswer: (item: Item, answer: ItemAnswer | null) => void
}) {
  const [all, setAll] = useState(false)
  const members = item.children ?? []
  const shown = all ? members : members.slice(0, SHOWN_MEMBERS)
  const hidden = members.length - shown.length
  return (
    <div className="q-sub-rows" data-testid="members">
      {shown.map((member) => {
        const picked = childAnswers[member.id]
        const kind = member.answers.link ?? member.answers.options[0]
        return (
          <div className="q-sub-row" key={member.id} data-member={member.id}>
            <span>
              <b>{member.what}</b>
            </span>
            {picked !== undefined ? (
              <span className="flex items-center gap-2">
                <Chosen item={member} answer={picked} onUndo={() => onAnswer(member, null)} />
              </span>
            ) : kind !== undefined ? (
              <button type="button" className="q-link" onClick={() => onAnswer(member, say(kind))}>
                {answerLabel(kind, member.family, member.answers.labels)}
              </button>
            ) : null}
            {member.why !== undefined ? <span className="d">{member.why}</span> : null}
          </div>
        )
      })}
      {hidden > 0 ? (
        <div className="q-sub-row more">
          <span>{hidden} more</span>
          <button type="button" className="q-link" onClick={() => setAll(true)}>
            Show {hidden} more
          </button>
        </div>
      ) : null}
    </div>
  )
}

export function ItemOpenOptions({
  item,
  onAnswer,
}: {
  item: Item
  onAnswer: (item: Item, answer: ItemAnswer | null) => void
}) {
  const options = item.answers.options.slice(0, 2)
  return (
    <>
      {options.map((kind, index) => (
        <button
          key={kind}
          type="button"
          className={cn("q-btn sm", index > 0 && "quiet")}
          onClick={() => onAnswer(item, say(kind))}
        >
          {answerLabel(kind, item.family, item.answers.labels)}
        </button>
      ))}
    </>
  )
}

export function ItemReply({ item, state }: { item: Item; state: RowState }) {
  if (
    item.reply === undefined ||
    !(state === "sent" || state === "open" || item.changedSinceReview === true)
  ) {
    return null
  }
  return (
    <div className="reply">
      <div className="who">
        <WhoMark who="agent" />
        The agent
      </div>
      <p className="m-0">{item.reply.text}</p>
      {item.answer?.note !== undefined && state !== "chosen" ? (
        <p className="m-0 text-muted-foreground" data-testid="you-asked">
          You asked: “{item.answer.note}”
        </p>
      ) : null}
    </div>
  )
}

export function ItemChatAnswer({ item, state }: { item: Item; state: RowState }) {
  if (state !== "open" || item.answer?.via !== "chat") return null
  return (
    <span className="q-dim" data-testid="chat-answer">
      {answeredWhere(item.answer)}
      {item.answer.note !== undefined ? ` · ${item.answer.note}` : ""}
    </span>
  )
}
