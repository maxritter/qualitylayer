import type { MouseEvent } from "react"

/**
 * A plain click on a link out of a card closes the card. A click that opens the link elsewhere (a new
 * tab or window) leaves it as it is.
 */
export const leaving = (onLeave: (() => void) | undefined) => (event: MouseEvent) => {
  const elsewhere = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
  if (event.button === 0 && !elsewhere) onLeave?.()
}
