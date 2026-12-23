// Verify as the person's review (Workflow model: verify.html): the person comes back to review the code,
// look, try and ship. Everything is finished, so the page opens with Why in one line (a section like the
// others), the code review, the Diagrams as tabs, the Interface (built, or as designed) and Done means as it ran.
// What turns up while they review goes straight to a fix round, and the header shows it rechecking.
// After the approval the Landing and pull request cards stand first, unchanged.

import { CheckIcon, GitPullRequestIcon } from "lucide-react"
import { Fragment, type ReactNode, useEffect, useMemo, useRef } from "react"
import { PAGE_PARTS } from "../../../core/factory/page-outline.ts"
import { pageOf } from "../../../core/factory/page-schema.ts"
import type { DocSection } from "../../api.ts"
import { inReview } from "../../model.ts"
import { draftsOf } from "../../review-workspace/line-drafts.ts"
import { publishCodeSummary, useWorkspaceShown } from "../../review-workspace/open.ts"
import { readableFiles, viewedCount } from "../../review-workspace/ReviewWorkspace.tsx"
import { Bands } from "../../step-page/bands/Bands.tsx"
import { FileRow } from "../../step-page/kit/FileRow.tsx"
import { readWholeFile } from "../../step-page/kit/read-file.ts"
import { addedFolds, beyondOutline, OutlineSections } from "../../step-page/page/OutlinePage.tsx"
import { useSelectionMark } from "../../step-page/StepPage.tsx"
import { StepTools } from "../../step-page/StepTools.tsx"
import { writtenSection } from "../../step-page/sections.ts"
import { PullRequestTurn } from "../../turn/PullRequestTurn.tsx"
import { ownPageProps, SkippedPageNote } from "../own-page.tsx"
import type { StepPageProps } from "../page-props.ts"
import { stageTitle } from "../stage-title.tsx"
import { factoryFolds, VerifyComponents } from "./factory-verify.tsx"
import { JiraSyncCard } from "./JiraSyncCard.tsx"
import { LandingCard } from "./LandingCard.tsx"
import { PullRequestCard } from "./PullRequestCard.tsx"
import { hasPullRequestPage, pullRequestHref } from "./pull-request-view.ts"
import { ReviewFolds, useChecks } from "./ReviewFolds.tsx"
import { reviewRecord } from "./record.ts"
import { reviewHeaderState } from "./review-header.ts"
import { verifyParts } from "./review-parts.tsx"
import { useWalkthrough } from "./use-walkthrough.ts"

export function ReviewStepPage(props: StepPageProps) {
  const live = props.mode === "live" && props.api !== undefined && inReview(props.task)
  const life = live && props.task.stage === "shipped" ? props.task.pullRequest : undefined
  // The header always comes first (Max, 10 November 2026): the pull request and landing cards
  // stand under it, above Why and Code, before and after the merge.
  const after = (
    <>
      {life !== undefined && props.api !== undefined ? (
        <div className="pr-top" data-testid="pull-request-top">
          <PullRequestTurn task={props.task} api={props.api} reload={props.reload} />
          <PullRequestCard
            life={life}
            taskId={props.task.id}
            api={props.api}
            reload={props.reload}
          />
        </div>
      ) : null}
      {live && props.api !== undefined ? (
        <LandingCard task={props.task} api={props.api} reload={props.reload ?? (() => {})} />
      ) : null}
      {live && props.task.ticket?.kind === "jira" && props.task.ticket.url ? (
        <JiraSyncCard
          taskId={props.task.id}
          ticketKey={
            props.task.ticket.label.replace(/^Jira issue\s+/i, "") || props.task.ticket.label
          }
          ticketUrl={props.task.ticket.url}
          onSynced={props.reload}
        />
      ) : null}
    </>
  )
  return <ReviewPage {...props} afterHeader={after} />
}

function useCodeSummarySync(
  task: StepPageProps["task"],
  mode: StepPageProps["mode"],
  walk: ReturnType<typeof useWalkthrough>["data"],
) {
  const workspace = useWorkspaceShown(task.id)
  const drafts = draftsOf(task).length
  useEffect(() => {
    if (workspace || mode !== "live") return
    publishCodeSummary(
      walk === null || !walk.counted
        ? null
        : {
            taskId: task.id,
            files: readableFiles(walk),
            read: viewedCount(task.id, walk),
            comments: drafts,
          },
    )
  }, [walk, task.id, drafts, workspace, mode])
  useEffect(() => (mode === "live" ? () => publishCodeSummary(null) : undefined), [mode])
}

function reviewGistOf(
  task: StepPageProps["task"],
  doc: StepPageProps["document"],
  sections: StepPageProps["sections"],
  header: ReturnType<typeof reviewHeaderState>,
  live: StepPageProps["live"] | undefined,
) {
  return {
    title: stageTitle(task, "verify"),
    actions: (
      <>
        {header.approved ? (
          <span className="bd-read rvw-approved" data-testid="review-approved">
            <CheckIcon aria-hidden="true" />
            Approved
          </span>
        ) : null}
        {hasPullRequestPage(task) ? (
          <a
            className="q-btn sm rvw-request"
            href={pullRequestHref(task)}
            title="Read the pull request"
            data-testid="read-pull-request"
          >
            <GitPullRequestIcon className="size-3.5" aria-hidden="true" />
            <span>Pull request</span>
          </a>
        ) : null}
        <StepTools doc={doc} cut={sections} live={live} />
      </>
    ),
    meta: header.meta,
    facts: header.facts,
    ...(header.fixing
      ? {
          now: {
            id: "Fixing",
            label: task.reviewFix === "judge" ? "the recheck runs" : "what turned up",
          },
        }
      : {}),
  }
}

/** The sections the agent added to Standard's file: its schema knows none of them. */
const ownWords = (sections: readonly DocSection[]) =>
  sections.filter(({ show, writer }) => show === "lead-folded" && writer === "agent")

function ReviewPage(props: StepPageProps & { afterHeader: ReactNode }) {
  const { task, document: doc, sections, api, state, mode } = props
  const live = state.closed || mode !== "live" ? undefined : props.live
  const root = useRef<HTMLDivElement | null>(null)
  // Selected words open the quick field here as on the other step pages.
  useSelectionMark(root, live)
  const stamp = JSON.stringify([doc.markdown, task.gate?.revision])
  const view = useWalkthrough(mode === "live" ? api : undefined, task.id, stamp)
  const walk = view.data
  useCodeSummarySync(task, mode, walk)

  const record = useMemo(() => reviewRecord(sections, walk?.why.sentence), [sections, walk?.why])
  const header = reviewHeaderState(task, state, walk)
  const gist = reviewGistOf(task, doc, sections, header, live)
  const checks = useChecks(task, state)
  const where = { state, mode, live }
  const part = verifyParts({
    why: record.why,
    // Once merged the code stays in the pull request: no row to open it.
    code: mode === "live" && !header.merged && (walk !== null || view.error !== null) ? view : null,
    diagrams: record.diagrams,
    screens: walk?.screens ?? [],
    acceptance: walk?.acceptance,
    points: header.points.length,
    passed: header.passed,
    checks,
    besideChecks: factoryFolds(task) !== null,
    onReload: props.reload,
    screensTask: mode === "live" ? task.id : undefined,
    task,
    api,
    ...where,
  })
  const page = useMemo(() => pageOf(task.factoryRun, "verify"), [task.factoryRun])
  const written = sections?.sections ?? []

  return (
    <div
      className="sp-page review-final"
      data-testid="step-page"
      data-step="verify"
      data-wide={page?.wide || undefined}
      data-compact={page?.compact || undefined}
      ref={root}
    >
      <Bands
        gist={gist}
        core={
          <>
            {props.afterHeader}
            <SkippedPageNote task={task} surface="verify" />
            {page === null ? (
              PAGE_PARTS.verify.map(({ id, title }) =>
                id === "checks" ? null : <Fragment key={id}>{part(id, title)?.node}</Fragment>,
              )
            ) : (
              <OutlineSections
                {...ownPageProps(props, page, walk)}
                part={part}
                markdownOf={(title) =>
                  writtenSection(written.find((section) => section.title === title)?.markdown)
                }
                tail={
                  <ReviewFolds
                    {...props}
                    checks={null}
                    added={addedFolds(beyondOutline(written, page.entries), where)}
                    joined
                  />
                }
                {...where}
              />
            )}
            <VerifyComponents {...props} />
          </>
        }
        folds={
          page === null ? (
            <ReviewFolds {...props} checks={checks} added={addedFolds(ownWords(written), where)} />
          ) : null
        }
        more={
          <FileRow
            file={doc.file}
            text="what the pull request description is made from"
            label="Read the record"
            onRead={() => {
              readWholeFile(task.id, doc.file)
            }}
          />
        }
      />
    </div>
  )
}
