// The answer a person goes back to: every card that shows an answered question starts from what was
// given (the choice, the choices, the words, the files), and sends only what is different from it.
import { useEffect, useLayoutEffect } from "react"
import type { AnsweredQuestion } from "../../core/task/question.ts"
import type { AnswerValue } from "../../interaction/contracts.ts"
import type { ChangedAnswer } from "../focus-question-model.ts"
import { answerFileUrl } from "./AnswerFiles.tsx"
import { draftFor, type QuestionDraft, useQuestionDraft, writeDraft } from "./drafts.ts"

/** What an answer of files alone says for the words. */
export const FILES_ONLY = "See attached files."

export type GivenAnswer = { picks: number[]; chosen?: number; words: string }

/** The given answer in the terms of the choices shown now: by label, as a question can be reworded. */
export function givenAnswer(answer: AnsweredQuestion, labels: readonly string[]): GivenAnswer {
  if (answer.words) {
    const filesOnly = answer.choice === FILES_ONLY && answer.files?.length
    return { picks: [], words: filesOnly ? "" : answer.choice }
  }
  const words = answer.note ?? ""
  if (answer.pickedLabels)
    return {
      picks: answer.pickedLabels.map((l) => labels.indexOf(l)).filter((i) => i >= 0),
      words,
    }
  const chosen = labels.indexOf(answer.choice)
  return { picks: [], words, ...(chosen >= 0 ? { chosen } : {}) }
}

const samePicks = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((i) => b.includes(i))

/** Whether sending `value` with the draft's files would only repeat the answer already given. */
export function repeatsAnswer(
  answer: AnsweredQuestion,
  labels: readonly string[],
  value: AnswerValue | ChangedAnswer,
  draft: QuestionDraft,
): boolean {
  const kept = draft.fromFiles ?? []
  if (draft.files.length !== kept.length || draft.files.some((f) => !kept.includes(f))) return false
  // "Not sure" took the recommendation; choosing it now says the person is sure.
  if (answer.kind === "unsure") return "unsure" in value
  const given = givenAnswer(answer, labels)
  if ("choice" in value) return value.choice === given.chosen
  if ("choices" in value) {
    const text = "text" in value ? value.text : "note" in value ? value.note : given.words
    return samePicks(value.choices, given.picks) && (text ?? "") === given.words
  }
  return "text" in value && answer.words === true && value.text.trim() === answer.choice
}

/** What Send under the words means: the words, else the files beside the choice or choices marked. */
export function composedAnswer(draft: QuestionDraft, chosen: number | undefined): AnswerValue {
  const words = draft.words.trim()
  if (draft.picks.length > 0) return { choices: draft.picks, ...(words ? { note: words } : {}) }
  if (words) return { text: words }
  return chosen === undefined ? { text: FILES_ONLY } : { choice: chosen }
}

async function filesOf(taskId: string, answer: AnsweredQuestion): Promise<File[]> {
  return Promise.all(
    (answer.files ?? []).map(async (file) => {
      const response = await fetch(answerFileUrl(taskId, answer, file.name))
      if (!response.ok) throw new Error(file.name)
      return new File([await response.blob()], file.name, { type: file.type })
    }),
  )
}

const FILES_FAILED = "The attached files could not be read. Attach them again to keep them."

/** Starts the draft from the answer given before, keeping what the person had not sent yet. */
function startFromGiven(key: string, given: AnsweredQuestion, labels: readonly string[]): void {
  const was = draftFor(key)
  if (was.from === given.at) return
  const { picks, words } = givenAnswer(given, labels)
  const unsent = was.from === undefined
  writeDraft(key, {
    picks: unsent && was.picks.length > 0 ? was.picks : picks,
    words: (unsent && was.words) || words,
    files: unsent ? was.files : [],
    error: null,
    from: given.at,
    fromFiles: given.files?.length ? undefined : [],
  })
}

/**
 * The question's draft, started from the answer given before. What the person typed or ticked since
 * wins, so switching questions loses nothing; `loading` until the answer's files are here.
 */
export function useAnswerDraft(
  key: string,
  given: AnsweredQuestion | undefined,
  labels: readonly string[],
  taskId: string | undefined,
): { draft: QuestionDraft; loading: boolean } {
  const draft = useQuestionDraft(key)
  const at = given?.at
  // biome-ignore lint/correctness/useExhaustiveDependencies: one start per answer; the labels belong to it
  useLayoutEffect(() => {
    if (given !== undefined) startFromGiven(key, given, labels)
  }, [key, at, draft.from])
  const loading = given !== undefined && (draft.from !== given.at || draft.fromFiles === undefined)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the files belong to this one answer
  useEffect(() => {
    if (given === undefined || !loading || !given.files?.length) return
    let gone = false
    const ready = (files: File[], error: string | null) => {
      const now = draftFor(key)
      if (gone || now.from !== given.at || now.fromFiles !== undefined) return
      writeDraft(key, { files: [...files, ...now.files], fromFiles: files, error })
    }
    void filesOf(taskId ?? "", given).then(
      (files) => ready(files, null),
      () => ready([], FILES_FAILED),
    )
    return () => {
      gone = true
    }
  }, [key, at, loading])
  return { draft, loading }
}
