// The one frame around every stage of every factory: icon and title with the tools on one row, then one
// quiet line: what it needs from the person, QualityLayer's facts, and what else there is to open. Below
// it stands either the page at a stop (StopPage) or the list of what agents do (StageList). Nothing here
// looks at what a stage is called.

import type { LucideIcon } from "lucide-react"
import { type ReactElement, type ReactNode, type Ref, useLayoutEffect, useRef } from "react"
import { useStepSupporting } from "./context.ts"
import "./stage-frame.css"

export type StageFrameProps = {
  icon: LucideIcon
  title: ReactNode
  /** Where the stage stands and what it needs, in one line (`metaLine`). */
  meta?: string | undefined
  /** The line of facts (StopFactsLine): from records, never from the page. */
  facts?: ReactNode
  /** What a click opens under the line (StopLines): the second opinion, the person's answers. */
  lines?: ReactNode
  /** Rounds, Memory, Compare, Copy, Export: the quiet tools, before and after the switch. */
  actions?: ReactNode
  /** `Result | Code · N files` at a stop, `Progress | Code · N files` while agents work. */
  switcher?: ReactNode
  /** What stands between the header and the body: quiet lines, a card that waits. */
  banner?: ReactNode
  children?: ReactNode
  /** The stage's id, for tests and links; `step-page` is the default test id. */
  stage?: string | undefined
  step?: string | undefined
  testId?: string
  rootRef?: Ref<HTMLDivElement>
}

/**
 * What the tools give up, one after the other, until they fit beside the title (stage-frame.css): Memory
 * its words, Copy and the others theirs, the switch its icons, a review's Post comment its words. Only
 * then may the row wrap.
 */
const FOLDS = ["", "1", "1 2", "1 2 3", "1 2 3 4", "1 2 3 4 5"]

/** Keeps title and tools on one row at the width there is. Measured, because every stage has other tools. */
function useToolFold() {
  const row = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const el = row.current
    if (el === null) return
    const fold = () => {
      for (const folded of FOLDS) {
        el.dataset.fold = folded
        if (el.scrollWidth <= el.clientWidth) return
      }
    }
    fold()
    const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fold)
    size?.observe(el)
    const content = new MutationObserver(fold)
    content.observe(el, { childList: true, subtree: true, characterData: true })
    return () => {
      size?.disconnect()
      content.disconnect()
    }
  }, [])
  return row
}

export function StageFrame({
  icon: Icon,
  title,
  meta,
  facts,
  lines,
  actions,
  switcher,
  banner,
  children,
  stage,
  step,
  testId = "step-page",
  rootRef,
}: StageFrameProps): ReactElement {
  const supporting = useStepSupporting()
  const row = useToolFold()
  return (
    <div
      className="sp-page stage-frame"
      data-testid={testId}
      data-stage={stage}
      data-step={step}
      ref={rootRef}
    >
      <div className="sp-doc bd-bands">
        <header className="bd-gist" data-testid="step-gist">
          <div className="stage-head" ref={row}>
            <h1>
              <Icon className="bd-title-icon" aria-hidden="true" />
              {title}
            </h1>
            {switcher || actions ? (
              <div className="bd-gist-actions">
                {switcher}
                {actions}
              </div>
            ) : null}
          </div>
          <div className="stage-line">
            {meta ? (
              <p className="bd-meta" data-testid="step-meta">
                {meta}
              </p>
            ) : null}
            {facts}
            {lines}
          </div>
        </header>
        {supporting}
        <div className="bd-core" data-testid="step-core">
          {banner}
          {children}
        </div>
      </div>
    </div>
  )
}
