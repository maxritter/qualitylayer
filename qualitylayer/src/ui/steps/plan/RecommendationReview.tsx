import { type KeyboardEvent, type MouseEvent, useRef, useState } from "react"
import type { Api, TaskDetail } from "../../api.ts"
import { useTurnSnapshot } from "../../turn/projection.ts"
import { RecommendationDialog } from "./RecommendationDialog.tsx"
import { openMembers, useRecommendationRows } from "./recommendation-rows.ts"

const TYPING = "input,textarea,select,[contenteditable]"

/** Only a plain A outside a field asks for the review. */
function isShortcut(event: KeyboardEvent, target: HTMLElement): boolean {
  const modified = event.metaKey || event.ctrlKey || event.altKey
  return !modified && event.key.toLowerCase() === "a" && target.closest(TYPING) === null
}

/** The card's recommendations button this click or key is for, or null. */
function recommendationsButton(event: MouseEvent | KeyboardEvent): HTMLButtonElement | null {
  const { target } = event
  if (!(target instanceof HTMLElement)) return null
  const button = target
    .closest(".qbc")
    ?.querySelector<HTMLButtonElement>('.qbc-help button[aria-keyshortcuts="A"]')
  if (!button || button.disabled) return null
  const meant = "key" in event ? isShortcut(event, target) : button.contains(target)
  return meant ? button : null
}

/** A legacy card accepts only its focused member. Use the same order as the server's next-question cursor. */
async function answerInOrder(task: TaskDetail, api: Api) {
  for (const member of openMembers(task)) {
    await api.focusQuestion?.(task.id, member.id)
    const choices = member.multi && member.recommendedChoices
    await api.answerQuestion(task.id, {
      id: member.id,
      ...(choices ? { choices } : { choice: member.recommended }),
    })
  }
}

// The task frame owns both question presentations. Keep each card's dispatch, retry and focus logic.
export function useRecommendationReview(task: TaskDetail, api: Api, reload: () => void) {
  const turn = useTurnSnapshot(task.id)
  const rows = useRecommendationRows(task, turn)
  const [review, setReview] = useState<{ button: HTMLButtonElement; snapshot: string } | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState("")
  const applying = useRef(false)
  const snapshot = JSON.stringify([task.id, rows])
  const capture = (event: MouseEvent | KeyboardEvent) => {
    if (applying.current || task.stage !== "plan") return
    const button = recommendationsButton(event)
    if (!button) return
    event.preventDefault()
    event.stopPropagation()
    setError("")
    setReview({ button, snapshot })
  }
  const same = review?.snapshot === snapshot && review.button.isConnected
  const applyThroughCard = (button: HTMLButtonElement) => {
    applying.current = true
    try {
      button.click()
    } finally {
      applying.current = false
      setReview(null)
    }
  }
  const apply = async () => {
    if (!same || sending) return
    if (turn?.batch) {
      applyThroughCard(review.button)
      return
    }
    setSending(true)
    try {
      await answerInOrder(task, api)
      setReview(null)
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not send answers. Review the remaining choices.",
      )
    } finally {
      setSending(false)
      reload()
    }
  }
  const dialog = review ? (
    <RecommendationDialog
      button={review.button}
      rows={rows}
      same={same}
      sending={sending}
      error={error}
      onClose={() => setReview(null)}
      onApply={() => void apply()}
    />
  ) : null
  return { dialog, capture }
}
