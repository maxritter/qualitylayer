// The page of a stage that builds, of any factory: how far the build is, its steps, what the agents
// decided and could not solve, how they shaped the code, and the raw record. It is the agents' page:
// nothing here waits for the person. A build that keeps no steps shows the agent's own list.

import { BanIcon, SplitIcon } from "lucide-react"
import { type ReactNode, useMemo } from "react"
import type { DocSections, TaskDetail } from "../../api.ts"
import { useTaskCode } from "../../review-workspace/useTaskCode.ts"
import type { StepDocument } from "../../step-page/document.ts"
import type { StepLive } from "../../step-page/live.ts"
import { bodyOf } from "../../step-page/sections.ts"
import { stripHtmlComments } from "../../step-page/strip-comments.ts"
import { BuildRecord } from "./BuildRecord.tsx"
import { BuildSteps } from "./BuildSteps.tsx"
import { DecisionRows, LimitRows } from "./Decided.tsx"
import { decisionRows, limitRows } from "./decisions.ts"
import { IconFold } from "./heads.tsx"
import { ProgramDesign } from "./ProgramDesign.tsx"
import type { StopLine } from "./stop-line.ts"
import type { BuildView } from "./view.ts"

export type BuildBodyProps = {
  task: TaskDetail
  view: BuildView
  meta: string
  stop: StopLine | null
  now: number
  document: StepDocument | null
  sections: DocSections | null
  live: StepLive | undefined
  /** The page Back leads to from the record. */
  place: string
  /** What stands here while the build keeps no steps. */
  without: ReactNode
}

function StoppedAt({ title, words }: StopLine) {
  return (
    <section className="ir-agent-stopped ir-agent-line im-stop" data-testid="build-stopped">
      <i className="ir-agent-stop" aria-hidden="true" />
      <h2>{title}</h2>
      <span className="ir-agent-line-sub">{words}</span>
    </section>
  )
}

const designOf = (sections: DocSections | null): string =>
  bodyOf(sections?.sections.find(({ title }) => title === "Program design")?.markdown ?? "")

const limitsOf = (document: StepDocument | null): string =>
  stripHtmlComments(document?.markers.find(({ name }) => name === "limits")?.fallback ?? "")

/** The change itself knows a step's files before anything of it is committed. */
function useChangedFiles(taskId: string, view: BuildView): BuildView {
  const change = useTaskCode(taskId)?.change
  if (!change) return view
  const steps = view.steps.map((step) => {
    const files = change.slices.find(({ n }) => n === step.n)?.files.length
    return step.status === "done" && files ? { ...step, files } : step
  })
  return { ...view, steps }
}

/** What the build left to read: it stands with and without steps. */
function Notes({
  task,
  document,
  sections,
  live,
  place,
}: Pick<BuildBodyProps, "task" | "document" | "sections" | "live" | "place">) {
  const notes = task.timeline?.notes
  const decided = useMemo(() => decisionRows(notes ?? []), [notes])
  const limits = limitRows(limitsOf(document))
  const design = designOf(sections)
  return (
    <>
      {limits.length > 0 ? (
        <IconFold title="Known limits" icon={BanIcon} count={limits.length}>
          <LimitRows rows={limits} />
        </IconFold>
      ) : null}
      {decided.length > 0 ? (
        <IconFold title="Decided while building" icon={SplitIcon} count={decided.length}>
          <DecisionRows rows={decided} />
        </IconFold>
      ) : null}
      {design === "" ? null : <ProgramDesign text={design} live={live} />}
      {document && document.markdown !== "" ? (
        <BuildRecord taskId={task.id} file={document.file} view={place} />
      ) : null}
    </>
  )
}

export function BuildBody(props: BuildBodyProps) {
  const { task, meta, stop, now, without } = props
  const view = useChangedFiles(task.id, props.view)
  return (
    <div className="im-build" data-testid="build-page">
      {stop ? <StoppedAt {...stop} /> : null}
      {view.steps.length > 0 ? (
        <BuildSteps taskId={task.id} view={view} meta={meta} now={now} />
      ) : (
        <>
          <p className="bd-meta">{meta}</p>
          {without}
        </>
      )}
      <Notes {...props} />
    </div>
  )
}
