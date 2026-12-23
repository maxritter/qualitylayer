// A jump on a step page: a header chip, a More link, a comment's anchor. It opens every fold the
// target sits in, scrolls to it and gives it the focus, so the keyboard and a screen reader land
// where the eye does.

import { sectionId } from "./sections.ts"

/**
 * Scroll an item of the page into view and give it the focus. `target` is the element's id; when
 * the page does not draw it, `section` (a section's title) is the fallback, so a line that names a
 * section still lands there.
 */
export function jumpTo(target: string | HTMLElement, section?: string): void {
  const el =
    typeof target === "string"
      ? (document.getElementById(target) ??
        (section !== undefined ? document.getElementById(sectionId(section)) : null))
      : target
  if (el === null) return
  for (let parent = el.parentElement; parent; parent = parent.parentElement)
    if (parent instanceof HTMLDetailsElement) parent.open = true
  el.scrollIntoView?.({ block: "center", behavior: "smooth" })
  if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1")
  el.focus?.({ preventScroll: true })
  el.classList.remove("sp-landed")
  void el.offsetWidth
  el.classList.add("sp-landed")
}

/** The DOM id a jump lands on for an item. */
export const jumpId = (id: string): string => `sp-${id.replace(/[^a-z0-9]+/gi, "-")}`
