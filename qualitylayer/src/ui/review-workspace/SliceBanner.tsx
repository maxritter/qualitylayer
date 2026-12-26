// The step the shown files belong to, above the code: its number and name, what it is for and what it
// builds on. Mark as viewed settles all of its files at once.

import { CheckIcon } from "lucide-react"
import type { WalkSlice } from "../../core/review/walkthrough.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { InlineMarkdown } from "../reader/DocReader.tsx"

const stepsWord = (steps: readonly number[]) =>
  steps.length === 1 ? `step ${steps[0]}` : `steps ${steps.join(", ")}`

export function SliceBanner({
  slice,
  viewed,
  total,
  scoped,
  onMarkViewed,
  onClearScope,
}: {
  slice: WalkSlice
  viewed: number
  total: number
  scoped: boolean
  onMarkViewed: (on: boolean) => void
  onClearScope?: () => void
}) {
  const allViewed = total > 0 && viewed === total
  return (
    <section
      className="rw-slice-banner"
      aria-label={`Step ${slice.n}`}
      data-testid="review-slice-banner"
    >
      <div className="rw-slice-banner-h">
        <span className="rw-slice-num" aria-hidden="true">
          {slice.n}
        </span>
        <b>
          <InlineMarkdown text={slice.title} />
        </b>
        {slice.dependsOn?.length ? (
          <span className="rw-tag" title={slice.dependsReason ?? undefined}>
            Builds on {stepsWord(slice.dependsOn)}
          </span>
        ) : null}
        <span className="rw-sp" />
        {scoped && onClearScope ? (
          <button type="button" className="rw-lnk" onClick={onClearScope}>
            All steps
          </button>
        ) : null}
        {total > 0 ? (
          <button
            type="button"
            className="rw-btn rw-slice-viewed-btn"
            aria-pressed={allViewed}
            onClick={() => onMarkViewed(!allViewed)}
          >
            <CheckIcon size={13} aria-hidden="true" />
            {allViewed ? "Viewed" : "Mark as viewed"}
          </button>
        ) : null}
      </div>
      {slice.summary !== "" ? (
        <p className="rw-slice-sum">
          <InlineMarkdown text={slice.summary} />
        </p>
      ) : null}
      {slice.decisions.length > 0 ? (
        <Disclosure
          className="rw-slice-dec"
          head={`Decided while building · ${slice.decisions.length}`}
        >
          <ul>
            {slice.decisions.map((decision) => (
              <li key={decision}>
                <InlineMarkdown text={decision} />
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </section>
  )
}
