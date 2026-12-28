// What a stop says beside its facts, and what each opens: the original request, amendments, the second
// opinion, decisions, screens and comments.

import type { ProofRow } from "../../../core/stop/types.ts"
import type { DocSections, TaskDetail } from "../../api.ts"
import { agentInfo } from "../../model-core.ts"
import { bodyOf } from "../../step-page/sections.ts"
import { reviewOf } from "../plan/plan-reviews.ts"
import type { StageView } from "../stage-view.ts"
import type { DrawnPageHandle } from "./DrawnPage.tsx"
import { planAmends } from "./plan-amends.ts"
import { planApproval } from "./plan-approval.ts"
import { ScreensLine } from "./ScreensLine.tsx"
import {
  AmendsLine,
  CommentsLine,
  DecidedLine,
  OriginalLine,
  SecondOpinionLine,
  UnsentLine,
} from "./StopLines.tsx"
import type { StopPageProps } from "./StopPage.tsx"
import type { useStopComments } from "./use-stop-comments.ts"

function secondOpinion(task: TaskDetail, sections: DocSections | null, live: boolean) {
  const written = sections?.sections.find((section) => section.title === "Reviews")?.markdown
  const run = task.helpers.find((helper) => helper.id === "review-plan")
  return {
    review: written === undefined ? null : reviewOf(bodyOf(written)),
    before: task.gate?.reviewedBefore === true,
    working: live,
    running: run === undefined ? undefined : run.state === "running",
  }
}

/** What the agent changed in an approved Plan. */
const amendsOf = (task: TaskDetail, surface: StageView["surface"]) =>
  surface === "plan" && planApproval(task).phase === "decided" ? planAmends(task.events) : []

export function StopPageLines({
  stop,
  proof,
  comments,
  drawn,
  working,
}: {
  stop: Pick<
    StopPageProps,
    "task" | "view" | "document" | "sections" | "decided" | "live" | "api" | "reload" | "revisions"
  >
  proof: readonly ProofRow[]
  comments: ReturnType<typeof useStopComments>
  drawn: DrawnPageHandle | null
  working: boolean
}) {
  const { task, view, document, sections, decided, live, api, reload, revisions } = stop
  const { surface } = view
  const editor = drawn?.editor ?? null
  return (
    <>
      {editor === null || editor.on || drawn?.queued ? null : (
        <UnsentLine count={drawn?.notes ?? 0} onOpen={editor.start} />
      )}
      {surface === "plan" ? (
        <OriginalLine task={task} api={api} agreement={document?.markdown ?? ""} />
      ) : null}
      <AmendsLine amends={amendsOf(task, surface)} />
      <SecondOpinionLine {...secondOpinion(task, surface === "plan" ? sections : null, working)} />
      {view.stop?.page ? null : revisions}
      <DecidedLine
        rows={decided}
        taskId={task.id}
        who={agentInfo(task.session?.agent).name}
        live={live}
      />
      {surface === "verify" ? (
        <ScreensLine
          taskId={task.id}
          api={api}
          live={live}
          reload={reload}
          proof={proof}
          evidence={task.evidence}
        />
      ) : null}
      <CommentsLine
        comments={comments.comments}
        held={comments.keep !== undefined}
        place={comments.place}
        onJump={(top) => drawn?.jump(top)}
        onRemove={comments.remove}
      />
    </>
  )
}
