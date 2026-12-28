// The question card's keys while the page, not the card, has the focus: answer, more and the arrow into
// the choices, unless something else on the page takes the key.

import { type RefObject, useEffect } from "react"
import { focusChoice } from "./ChoiceList.tsx"

const BLOCKED_WINDOW_SELECTOR =
  'input, textarea, select, a, summary, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="menuitem"]'

const NAV_TAB_SELECTOR = '[role="tab"], .tb-step, #rs-tab-files, #rs-tab-comments'

function isWindowKeyBlocked(event: globalThis.KeyboardEvent, card: HTMLElement | null): boolean {
  if (event.defaultPrevented || card?.contains(event.target as Node)) return true
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return true
  const active = document.activeElement as HTMLElement | null
  if (active?.isContentEditable || active?.closest(BLOCKED_WINDOW_SELECTOR)) return true
  const navigation = active?.matches(NAV_TAB_SELECTOR)
  return Boolean(active?.closest('button, [role="button"]') && !navigation)
}

export function useBatchWindowKeys(
  card: RefObject<HTMLElement | null>,
  title: RefObject<HTMLHeadingElement | null>,
  shortcut: RefObject<((event: globalThis.KeyboardEvent) => void) | null>,
) {
  useEffect(() => {
    const enter = (event: globalThis.KeyboardEvent) => {
      if (isWindowKeyBlocked(event, card.current)) return
      if (event.key === "ArrowDown" && document.activeElement === document.body) {
        event.preventDefault()
        if (!focusChoice(card.current)) title.current?.focus()
      } else if (/^[1-9mra]$/i.test(event.key)) {
        shortcut.current?.(event)
      }
    }
    window.addEventListener("keydown", enter)
    return () => window.removeEventListener("keydown", enter)
  }, [card, title, shortcut])
}
