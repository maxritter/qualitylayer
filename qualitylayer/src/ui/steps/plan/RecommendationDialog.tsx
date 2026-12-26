import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { RecommendationRow } from "./recommendation-rows.ts"

/** The strip button of the card that opens this question, where the card has one. */
function questionButton(button: HTMLButtonElement, text: string) {
  const strip = button.closest(".qbc")?.querySelectorAll<HTMLButtonElement>(".bq-i") ?? []
  return Array.from(strip).find((item) => item.getAttribute("aria-label")?.endsWith(`: ${text}`))
}

export function RecommendationDialog({
  button,
  rows,
  same,
  sending,
  error,
  onClose,
  onApply,
}: {
  /** The card's own button that asked for the review. */
  button: HTMLButtonElement
  rows: readonly RecommendationRow[]
  /** The questions are still those the review was opened for. */
  same: boolean
  sending: boolean
  error: string
  onClose: () => void
  onApply: () => void
}) {
  const complete = rows.length >= 2 && rows.every((row) => row.label)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !sending) onClose()
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-auto sm:max-w-[660px]">
        <DialogTitle>Review recommendations</DialogTitle>
        <DialogDescription>Check each answer before applying the set.</DialogDescription>
        {error ? <p role="alert">{error}</p> : null}
        {!same && !sending ? (
          <p role="alert">The questions changed. Reopen the review to see the current answers.</p>
        ) : null}
        <ol className="divide-y divide-border">
          {rows.map((row) => {
            const jump = questionButton(button, row.text)
            return (
              <li key={row.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                <div>
                  {row.text}
                  <strong className="block">
                    {row.label || "Open this question to review its choices"}
                  </strong>
                </div>
                {jump && !jump.disabled ? (
                  <Button
                    size="sm"
                    disabled={sending}
                    variant="outline"
                    onClick={() => {
                      onClose()
                      jump.click()
                    }}
                  >
                    Review
                  </Button>
                ) : null}
              </li>
            )
          })}
        </ol>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={sending} onClick={onClose}>
            Back
          </Button>
          <Button disabled={sending || !same || !complete} onClick={onApply}>
            {sending ? "Sending…" : "Apply recommendations"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
