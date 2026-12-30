import type { MoreRequest } from "../core/task/question.ts"
import { recommendedIndices, recommendedLabel } from "../interaction/question-recommendations.ts"
import type { TaskDetail } from "./api.ts"
import {
  dispatchAllRecommendations,
  dispatchQuestionAnswer,
  type SentState,
} from "./focus-question-dispatch.ts"
import type { Asked, Ordered, QuestionActions, QuestionAnswer } from "./focus-question-model.ts"
import { toggleDraftPick, type useQuestionDraft } from "./turn/drafts.ts"

type ActionOpts = {
  question: Asked
  actions: QuestionActions | undefined
  draftKey: string
  draft: ReturnType<typeof useQuestionDraft>
  revision: string
  budget: boolean
  choices: Ordered[]
  recommended: Ordered | undefined
  picks: number[]
  openMembers: NonNullable<TaskDetail["batch"]>["members"]
  sending: React.RefObject<boolean>
  sendingAll: React.RefObject<boolean>
  field: React.RefObject<HTMLTextAreaElement | null>
  trigger: React.RefObject<HTMLButtonElement | null>
  setBusy: (b: boolean) => void
  setSent: (s: SentState | null) => void
  setConfirmation: (c: { revision: string; index: number } | null) => void
  setAsked: (m: MoreRequest | null) => void
  setChoosing: (v: boolean) => void
}

/** What was typed beside the ticks goes along with them. */
const noteOf = (words: string) => (words.trim() ? { note: words.trim() } : {})

function createSelectionHandlers(
  opts: ActionOpts,
  send: (answer: QuestionAnswer, label?: string, index?: number) => Promise<boolean>,
) {
  const { question, draft, revision, budget, choices, picks } = opts
  const pick = (item: Ordered) => {
    if (item.choice.words === true) {
      opts.field.current?.focus()
      return
    }
    if (item.choice.confirm) {
      opts.setConfirmation({ revision, index: item.index })
      return
    }
    opts.setConfirmation(null)
    void send({ choice: item.index }, item.choice.label, item.index)
  }
  const choose = (index: number) => {
    const item = choices.find((c) => c.index === index)
    if (item !== undefined) pick(item)
  }
  const ownAnswer = () => {
    if (budget) return
    if (picks.length > 0) return sendPicks()
    const words = draft.words.trim()
    if (words !== "" || draft.files.length)
      void send({ text: words || "See attached files." }, words || "See attached files.")
  }
  const toggle = (index: number) => toggleDraftPick(opts.draftKey, index)
  const sendPicks = () => {
    if (picks.length > 0)
      void send(
        { choices: picks, ...noteOf(draft.words) },
        picks.map((i) => question.choices[i]?.label ?? "").join(" + "),
      )
  }
  return { pick, choose, ownAnswer, toggle, sendPicks }
}

export function buildAskingActions(opts: ActionOpts) {
  const { question, actions, draftKey, budget, recommended } = opts
  const send = (answer: QuestionAnswer, label?: string, index?: number) =>
    actions === undefined || opts.sending.current || opts.sendingAll.current
      ? Promise.resolve(false)
      : dispatchQuestionAnswer({
          actions,
          question,
          draftKey,
          answer,
          label,
          index,
          sending: opts.sending,
          setBusy: opts.setBusy,
          setSent: opts.setSent,
        })
  const selection = createSelectionHandlers(opts, send)
  const askMore = async (request: string) => {
    opts.setAsked({ request, at: Date.now() })
    opts.setChoosing(false)
    if (!(await send({ more: true, request }))) opts.setAsked(null)
  }
  const closeMore = () => {
    opts.setChoosing(false)
    opts.trigger.current?.focus({ preventScroll: true })
  }
  const takeRecommendation = () => {
    if (budget) return
    if (question.multi && question.recommendedChoices)
      void send({ choices: recommendedIndices(question) }, recommendedLabel(question))
    else if (recommended !== undefined) selection.pick(recommended)
  }
  const takeAllRecommendations = () =>
    opts.sendingAll.current ||
    opts.sending.current ||
    opts.openMembers.length < 2 ||
    !actions?.answerRest
      ? Promise.resolve()
      : dispatchAllRecommendations({
          actions,
          openMembers: opts.openMembers,
          draftKey,
          sendingAll: opts.sendingAll,
          setBusy: opts.setBusy,
        })
  return {
    send,
    ...selection,
    askMore,
    closeMore,
    takeRecommendation,
    takeAllRecommendations,
  }
}
