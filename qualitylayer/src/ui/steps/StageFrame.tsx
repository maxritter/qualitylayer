// The one frame around the page of every stage of every factory: what stands above it in the task's two
// rows (shell/bar-slots.tsx), and below them the page at a stop (StopPage) or the list of what agents do
// (StageList). Its name is the step's tab, right above, and a heading for a screen reader. Nothing here
// looks at what a stage is called.

import type { ReactElement, ReactNode, Ref } from "react"
import type { Fact } from "../shell/bar-facts.ts"
import { BarDecision, BarFact, BarMenu, BarTools } from "../shell/bar-slots.tsx"
import { useStepSupporting } from "./context.ts"
import "./stage-frame.css"

export type StageFrameProps = {
  /** The page's name, for a screen reader: the open tab says it to everyone else. */
  name: ReactNode
  /** What is known here, in the first row, in their order; more may be drawn as `BarFact`s. */
  facts?: readonly Fact[] | undefined
  /** What draws `BarFact`s of its own: the second opinion, the person's answers. */
  lines?: ReactNode
  /** Edit, Share and Sections at the end of the second row; while the page is edited, Edit's own. */
  tools?: ReactNode
  /** The page's part of the ⋯ menu: Copy, Compare, Memory. */
  menu?: ReactNode
  /** What the person starts from here where nothing is approved: a review's comment and its fixes. */
  decision?: ReactNode
  /** What stands between the rows and the body: quiet lines, a card that waits. */
  banner?: ReactNode
  children?: ReactNode
  /** The stage's id, for tests and links; `step-page` is the default test id. */
  stage?: string | undefined
  step?: string | undefined
  testId?: string
  rootRef?: Ref<HTMLDivElement>
}

export function StageFrame({
  name,
  facts = [],
  lines,
  tools,
  menu,
  decision,
  banner,
  children,
  stage,
  step,
  testId = "step-page",
  rootRef,
}: StageFrameProps): ReactElement {
  const supporting = useStepSupporting()
  return (
    <div
      className="sp-page stage-frame"
      data-testid={testId}
      data-stage={stage}
      data-step={step}
      ref={rootRef}
    >
      {facts.map(({ key, open, panel, ...fact }, at) => (
        <BarFact key={key} id={key} rank={at} onOpen={open} {...fact}>
          {panel}
        </BarFact>
      ))}
      {lines}
      {tools ? <BarTools>{tools}</BarTools> : null}
      {menu ? (
        <BarMenu id="page" rank={2}>
          {menu}
        </BarMenu>
      ) : null}
      {decision ? <BarDecision>{decision}</BarDecision> : null}
      <div className="sp-doc bd-bands">
        <h2 className="sr-only">{name}</h2>
        {supporting}
        <div className="bd-core" data-testid="step-core">
          {banner}
          {children}
        </div>
      </div>
    </div>
  )
}
