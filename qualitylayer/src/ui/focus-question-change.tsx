import { useState } from "react"
import type { AnsweredQuestion } from "../core/task/question.ts"
import { recommendedIndices } from "../interaction/question-recommendations.ts"
import type { ChangedAnswer, QuestionActions } from "./focus-question-model.ts"
import { InlineMarkdown } from "./reader/DocReader.tsx"
import { ChoiceList } from "./turn/ChoiceList.tsx"
import { clearDraft, toggleDraftPick, writeDraft } from "./turn/drafts.ts"
import { composedAnswer, givenAnswer, repeatsAnswer, useAnswerDraft } from "./turn/given-answer.ts"
import { QuestionComposer } from "./turn/QuestionComposer.tsx"

/**
 * Change on a receipt: the same choices again and the field, holding the answer as it was given. A
 * one-answer question sends the new choice at once; a several-answer one shows every current pick
 * checked and Save sends the whole set. The same answer again sends nothing.
 */
export function ChangeCard({
  taskId,
  last,
  who,
  actions,
  onDone,
}: {
  taskId?: string
  last: AnsweredQuestion
  who: string
  actions: QuestionActions
  onDone: () => void
}) {
  const labels = last.choices ?? []
  const several = last.multi === true
  const key = `${taskId ?? "local"}:change:${last.id ?? last.number}`
  const { draft, loading } = useAnswerDraft(key, last, labels, taskId)
  const [saving, setSaving] = useState(false)
  const busy = saving || loading
  const { chosen } = givenAnswer(last, labels)
  const done = () => {
    clearDraft(key)
    onDone()
  }
  const send = async (answer: ChangedAnswer) => {
    if (repeatsAnswer(last, labels, answer, draft)) return done()
    setSaving(true)
    try {
      const files = draft.files.length > 0 ? [draft.files] : []
      const change = {
        ...answer,
        ...(last.id ? { id: last.id } : {}),
        replaces: last.changed?.at ?? last.at,
      }
      if (await actions.change(last.number, change, ...files)) done()
    } finally {
      setSaving(false)
    }
  }
  const own = draft.words.trim()
  const composed = composedAnswer(draft, chosen) as ChangedAnswer
  const answer: ChangedAnswer =
    several && draft.picks.length > 0
      ? { choices: draft.picks, ...(own !== "" ? { text: own } : {}) }
      : composed
  const empty = own === "" && draft.picks.length === 0 && draft.files.length === 0
  return (
    <section
      className="qbc fq-card"
      data-testid="focus-change"
      aria-label={`Change question ${last.number}`}
    >
      <header className="qbc-top">
        <span className="qbc-yt">
          <i aria-hidden="true" />
          Your turn
        </span>
        <span className="bq-t">
          Question {last.number} · change your answer · {who} hears of it next
        </span>
      </header>
      <div className="qbc-question">
        <h2>
          <InlineMarkdown text={last.question} />
        </h2>
        <ChoiceList
          choices={labels.map((label) => ({ label }))}
          recommended={
            last.recommended === undefined
              ? []
              : recommendedIndices({ ...last, recommended: last.recommended })
          }
          inOrder={false}
          grade={1}
          theme="light"
          idPrefix={`change-${last.number}`}
          disabled={busy}
          {...(several
            ? { multi: { on: draft.picks, toggle: (index) => toggleDraftPick(key, index) } }
            : { chosen, onChoose: (index: number) => void send({ choice: index }) })}
          testId="focus-change-choice"
        />
        <QuestionComposer
          id={`change-own-${last.number}`}
          words={draft.words}
          files={draft.files}
          onWords={(words) => writeDraft(key, { words, error: null })}
          onFiles={(files) => writeDraft(key, { files, error: null })}
          error={draft.error}
          busy={busy}
          canSend={!empty && !repeatsAnswer(last, labels, answer, draft)}
          submit={() => void send(answer)}
          testId="focus-change"
          {...(several
            ? {
                placeholder: "Add one in your own words…",
                label: "Add your own answer",
                showLabel: false,
                sendLabel: "Save",
              }
            : {})}
        />
        <div className="qbc-help">
          <button type="button" className="q-link" data-testid="focus-change-keep" onClick={done}>
            Keep my answer
          </button>
        </div>
      </div>
    </section>
  )
}
