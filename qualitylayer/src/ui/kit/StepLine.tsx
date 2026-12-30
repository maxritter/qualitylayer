// ⌘↵ for the one main button of a page.

import { createContext, useContext, useEffect, useRef } from "react"

type MainAction = { onClick: () => void; disabled?: boolean }

const editable = (target: EventTarget | null): boolean => {
  const el = target as HTMLElement | null
  return (
    el !== null && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))
  )
}

/** A dialog or sheet is open, or the key came from inside one: the page behind it is not the one being answered. */
const behindDialog = (target: EventTarget | null): boolean =>
  (target instanceof Element && target.closest('[role="dialog"], [role="alertdialog"]') !== null) ||
  document.querySelector('[role="dialog"][data-open], [role="alertdialog"][data-open]') !== null

/** Something on the page has to be finished first: the shortcut rests with the button. */
export const MainShortcutWaits = createContext(false)

/** ⌘↵ and Ctrl+Enter run the main button, unless a field is being typed in, a dialog is open or it is disabled. */
export function useMainShortcut(main: MainAction | undefined) {
  const waits = useContext(MainShortcutWaits)
  const latest = useRef(main)
  latest.current = waits ? undefined : main
  useEffect(() => {
    const on = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.defaultPrevented)
        return
      if (editable(event.target) || behindDialog(event.target)) return
      const current = latest.current
      if (current === undefined || current.disabled === true) return
      event.preventDefault()
      current.onClick()
    }
    window.addEventListener("keydown", on)
    return () => window.removeEventListener("keydown", on)
  }, [])
}
