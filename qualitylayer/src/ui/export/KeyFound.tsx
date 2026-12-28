// The page seems to hold a key, so nothing left yet: where it is, going back, and going on all the same.

import { ArrowLeftIcon, TriangleAlertIcon } from "lucide-react"
import { type RefObject, useLayoutEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import type { FoundKey } from "../api-share.ts"
import { keyFoundWords } from "../share-words.ts"

export function KeyFound({
  found,
  done,
  backRef,
  onBack,
  onAnyway,
}: {
  found: FoundKey
  /** What did not happen yet, and does when the person goes on. */
  done: "shared" | "saved"
  backRef: RefObject<HTMLButtonElement | null>
  onBack: () => void
  onAnyway: (confirm: string) => void
}) {
  return (
    <fieldset className="q-share-ask" data-testid="share-key-found">
      <legend className="sr-only">A key was found</legend>
      <p className="q-export-warning" role="alert">
        <TriangleAlertIcon aria-hidden="true" />
        <span>
          {keyFoundWords(found)} Nothing was {done} yet.
        </span>
      </p>
      <div className="q-share-actions">
        <Button ref={backRef} className="q-export-go" onClick={onBack}>
          <ArrowLeftIcon aria-hidden="true" />
          Go back
        </Button>
        <Button variant="ghost" onClick={() => onAnyway(found.confirm)}>
          {done === "shared" ? "Share anyway" : "Save anyway"}
        </Button>
      </div>
    </fieldset>
  )
}

/** A question and the button it stands for take each other's place, and the focus goes along. */
export function useAskedFocus(asked: boolean) {
  const back = useRef<HTMLButtonElement | null>(null)
  const go = useRef<HTMLButtonElement | null>(null)
  const was = useRef(asked)
  useLayoutEffect(() => {
    if (was.current === asked) return
    was.current = asked
    // Whoever types in the card meanwhile keeps the focus.
    const typing = document.activeElement?.closest("[data-testid=share-card] input")
    const next = asked ? back : go
    if (!typing) next.current?.focus()
  }, [asked])
  return { back, go }
}
