// The pager under a Settings list that outgrew one page of 10 (DESIGN.md › Settings):
// "1–10 of 25", Previous and Next. It exists only while the list has more than one page; the
// caller decides that. Focus stays on the button pressed and moves only when that button turns off.

import { useRef } from "react"
import "./list-pages.css"

/** A short page: the newest few, 10 at a time. */
export const PAGE_SIZE = 10

export function ListPages({
  page,
  total,
  matched,
  change,
  noun,
  plural = `${noun}s`,
  size = PAGE_SIZE,
}: {
  page: number
  /** Every item the list holds, before any search or filter. */
  total: number
  /** The items that match the search and filter. */
  matched: number
  change: (page: number) => void
  /** "member", "session": the word in the buttons' accessible names. */
  noun: string
  plural?: string
  size?: number
}) {
  const previous = useRef<HTMLButtonElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const last = Math.ceil(matched / size) - 1
  const turn = (at: number, direction: "previous" | "next") => {
    change(at)
    if (at === 0 && direction === "previous") next.current?.focus()
    if (at === last && direction === "next") previous.current?.focus()
  }
  return (
    <nav
      className="q-md-pages"
      aria-label={`${noun.charAt(0).toUpperCase()}${noun.slice(1)} pages`}
    >
      <span aria-live="polite" aria-atomic="true">
        {page * size + 1}–{Math.min((page + 1) * size, matched)} of {matched}
        {matched === total
          ? ` ${plural}`
          : ` ${matched === 1 ? "match" : "matches"} · ${total} ${plural}`}
      </span>
      <div>
        <button
          ref={previous}
          type="button"
          className="q-btn sm"
          disabled={page === 0}
          aria-label={`Previous ${noun} page`}
          onClick={() => turn(page - 1, "previous")}
        >
          Previous
        </button>
        <span>
          Page {page + 1} of {last + 1}
        </span>
        <button
          ref={next}
          type="button"
          className="q-btn sm"
          disabled={page === last}
          aria-label={`Next ${noun} page`}
          onClick={() => turn(page + 1, "next")}
        >
          Next
        </button>
      </div>
    </nav>
  )
}
