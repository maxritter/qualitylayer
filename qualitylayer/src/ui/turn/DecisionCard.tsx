// What a teammate asks of the Plan, one at a time: the same card every question uses (layout "A" of
// the question redesign). Your turn and where this one sits ("Plan · decision 2 of 3, then Approve the
// Plan"), the words, what it is, then one column of rows with the item's answers. A words row moves
// focus to the own-answer field; the field's Enter sends it. No frame.

import { ListChecksIcon } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { FLOW_STEPS } from "../../core/flow.ts"
import { answerLabel, type Item, type ItemAnswer } from "../../core/items.ts"
import type { QuestionChoice } from "../../core/task/question.ts"
import { useApprovedThere } from "../asked-there.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { agentInfo } from "../model.ts"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import { useMeanwhile } from "../shell/panel-agent.ts"
import { ChoiceList } from "./ChoiceList.tsx"
import {
  DecisionHeader,
  deliverDecisionAnswer,
  handleDecisionKeyDown,
} from "./DecisionCardParts.tsx"
import { useQuestionDraft, writeDraft } from "./drafts.ts"
import { goneOf } from "./MoreRequest.tsx"
import { QuestionComposer } from "./QuestionComposer.tsx"
import "./question-batch.css"
import "./question-focus.css"

/** The answer that asks for words: its row moves focus to the field. */
const WORDS: ItemAnswer["kind"] = "reply"

function buildDecisionMeta(item: Item, index: number, total: number) {
  const many = total > 1
  const stepLabel = FLOW_STEPS.find((step) => step.id === item.step)?.label ?? "Plan"
  const place = many ? `decision ${index + 1} of ${total}` : "decision"
  const context = `${stepLabel} · ${place}${item.step === "plan" ? ", then Approve the Plan" : ""}`
  const choices: QuestionChoice[] = item.answers.options.map((kind) => ({
    label: answerLabel(kind, item.family, item.answers.labels),
    ...(kind === WORDS ? { words: true as const } : {}),
  }))
  return { many, stepLabel, context, choices }
}

function composerCopy(editing: ItemAnswer["kind"] | null) {
  if (editing) return { label: "Reply to this feedback", sendLabel: "Send reply" }
  return { label: "Your own answer", sendLabel: "Send" }
}

function DecisionIntro({
  item,
  stepLabel,
  who,
  stopped,
}: {
  item: Item
  stepLabel: string
  who: string
  stopped: boolean
}) {
  const meanwhile = useMeanwhile(who)
  return (
    <>
      <h2>
        <InlineMarkdown text={item.what} />
      </h2>
      {item.why ? (
        <p className="qbc-why">
          <InlineMarkdown text={item.why} />
        </p>
      ) : null}
      <div className="qbc-meta">
        <span className="qbc-settles">
          <ListChecksIcon aria-hidden="true" />
          <span>{item.step === "plan" ? "In the Plan" : `In ${stepLabel}`}</span>
          <span>{item.kindLabel}</span>
        </span>
        <span className={stopped ? "qbc-live off" : "qbc-live"}>
          <i aria-hidden="true" />
          {stopped ? `${who} stopped waiting` : meanwhile}
        </span>
      </div>
    </>
  )
}

function useDecisionSubmission({
  draftKey,
  item,
  note,
  files,
  busy,
  onAnswer,
}: {
  draftKey: string
  item: Item
  note: string
  files: File[]
  busy: boolean
  onAnswer: (item: Item, answer: ItemAnswer, files?: File[]) => boolean | Promise<boolean>
}) {
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const locked = busy || sending
  const deliver = async (kind: ItemAnswer["kind"], words = note.trim()) => {
    if (locked) return
    setSending(true)
    setProblem(null)
    const err = await deliverDecisionAnswer({ draftKey, item, kind, words, files, onAnswer })
    if (err !== null) setProblem(err)
    setSending(false)
  }
  return { locked, problem, deliver }
}

export function DecisionCard({
  item,
  index,
  total,
  busy = false,
  onAnswer,
  onPrevious,
  onNext,
  surface,
  foot,
}: {
  item: Item
  index: number
  total: number
  busy?: boolean
  onAnswer: (item: Item, answer: ItemAnswer, files?: File[]) => boolean | Promise<boolean>
  onPrevious: () => void
  onNext: () => void
  surface: TaskSurfaceProps
  /** What stands in the helpers row, on the card's own measure (the way into the whole document). */
  foot: ReactNode
}) {
  const key = `item:${surface.task.id}:${item.id}`
  const draft = useQuestionDraft(key)
  const editing = draft.answerKind ?? null
  const note = draft.words
  const files = draft.files
  const field = useRef<HTMLTextAreaElement>(null)
  const setEditing = (answerKind: ItemAnswer["kind"] | null) =>
    writeDraft(key, { answerKind, writing: true })
  const { locked, problem, deliver } = useDecisionSubmission({
    draftKey: key,
    item,
    note,
    files,
    busy,
    onAnswer,
  })

  useEffect(() => {
    if (editing) field.current?.focus()
  }, [editing])

  const choose = (kind: ItemAnswer["kind"]) => {
    if (kind === WORDS) setEditing(kind)
    else void deliver(kind)
  }

  const meta = buildDecisionMeta(item, index, total)
  const who = agentInfo(surface.task.session?.agent).name
  const stopped = goneOf(surface.task.live?.signals ?? null, Date.now()) !== null
  const composer = composerCopy(editing)
  const there = useApprovedThere(surface.task)
  const editingProps = editing ? { placeholder: "", onCancel: () => setEditing(null) } : {}

  return (
    <section
      className="qbc fq-decision"
      aria-label="Your turn"
      tabIndex={-1}
      data-testid="decision-card"
      data-item-id={item.id}
      onKeyDown={(event) =>
        !there &&
        handleDecisionKeyDown({
          event,
          locked,
          options: item.answers.options,
          onPrevious,
          onNext,
          onChoose: choose,
        })
      }
    >
      <DecisionHeader
        context={meta.context}
        many={meta.many}
        index={index}
        total={total}
        locked={locked}
        onPrevious={onPrevious}
        onNext={onNext}
      />
      <div className="qbc-question">
        <DecisionIntro item={item} stepLabel={meta.stepLabel} who={who} stopped={stopped} />
        {there ? (
          <p className="qbc-why">Decide this in the window where {who} runs.</p>
        ) : (
          <>
            <ChoiceList
              choices={meta.choices}
              recommended={[]}
              grade={1}
              theme={surface.theme}
              idPrefix={`decision-${item.id}`}
              onChoose={(n) => {
                const kind = item.answers.options[n]
                if (kind !== undefined) choose(kind)
              }}
              disabled={locked}
              testId="decision-choice"
            />
            <QuestionComposer
              id={`decision-note-${item.id}`}
              label={composer.label}
              showLabel={editing !== null}
              words={note}
              files={files}
              field={field}
              onWords={(words) => writeDraft(key, { words, writing: true })}
              onFiles={(nextFiles) => writeDraft(key, { files: nextFiles, writing: true })}
              busy={locked}
              error={problem}
              submit={() => void deliver(editing ?? WORDS)}
              sendLabel={composer.sendLabel}
              {...editingProps}
            />
          </>
        )}
        <div className="qbc-help">{foot}</div>
      </div>
    </section>
  )
}
