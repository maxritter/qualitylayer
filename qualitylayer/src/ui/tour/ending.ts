// Done in the tour returns to Home; once Home is there, the ending plays from the Start button of the
// page before the first task, else from the sidebar's + (New).

import { useEffect } from "react"
import { gentleNow } from "../motion.ts"
import { celebrate } from "./celebrate.ts"
import { takeTourEnding } from "./session.ts"

/** Home is back and the tour's fade has finished: a short beat, then the burst. */
export const ENDING_DELAY = 260

export function useTourEnding(ready: boolean): void {
  useEffect(() => {
    if (!ready || !takeTourEnding()) return
    const timer = setTimeout(() => {
      const button =
        document.querySelector<HTMLElement>(
          "[data-testid=first-start], [data-testid=fresh-home] .q-btn.primary",
        ) ?? document.querySelector<HTMLElement>("[data-testid=new-task-button]")
      celebrate(button, gentleNow() ? "gentle" : "full")
    }, ENDING_DELAY)
    return () => clearTimeout(timer)
  }, [ready])
}
