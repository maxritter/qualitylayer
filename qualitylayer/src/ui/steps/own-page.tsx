// What the three step pages share when a factory wrote them: the outline the task keeps, its building
// blocks with their data, and the files that open in the review.

import { InfoIcon } from "lucide-react"
import type { ReactNode } from "react"
import { sharedPageFile, skippedPageText } from "../../core/factory/page-files.ts"
import type { PageSurface } from "../../core/factory/page-outline.ts"
import type { FactoryPageOutline } from "../../core/factory/page-schema.ts"
import type { Walkthrough } from "../../core/review/walkthrough.ts"
import type { ComponentIntent } from "../../factory-contracts.ts"
import { LiveComponent } from "../components-protocol/index.ts"
import { openReviewWorkspace } from "../review-workspace/open.ts"
import type { OutlineSectionsProps } from "../step-page/page/OutlinePage.tsx"
import type { StepPageProps } from "./page-props.ts"
import { useWalkthrough } from "./verify/use-walkthrough.ts"
import "./no-step-note.css"

/** The page this step would have, left aside for the error in it; nothing when none was. */
export function SkippedPageNote({
  task,
  surface,
}: {
  task: Pick<StepPageProps["task"], "factoryRun">
  surface: PageSurface
}) {
  const files = [sharedPageFile("repository", surface), sharedPageFile("person", surface)]
  return (task.factoryRun?.skippedPages ?? [])
    .filter(({ file }) => files.includes(file))
    .map((page) => (
      <p key={page.file} className="no-step-note" data-testid="skipped-page">
        <InfoIcon aria-hidden="true" />
        {skippedPageText(page)}
      </p>
    ))
}

/** The change's files, read for a page that lists some; Verify's page has them already. */
export function useChange(
  { task, mode, api, document }: StepPageProps,
  page: FactoryPageOutline | null,
): Walkthrough | null {
  const lists = page?.sections.some(({ format }) => format === "files") === true
  return useWalkthrough(mode === "live" && lists ? api : undefined, task.id, document.markdown).data
}

function anchoredEntries(entries: FactoryPageOutline["entries"], cut: StepPageProps["sections"]) {
  const anchors = new Map(cut?.sections.map(({ title, anchor }) => [title, anchor]))
  return entries.map((entry) => ({
    ...entry,
    anchor: anchors.get(entry.part?.title ?? entry.title),
  }))
}

/** What the outline of a task's page draws with, besides the page's own parts and words. */
export function ownPageProps(
  { task, mode, live, approvalActive, sections }: StepPageProps,
  { entries, surface }: FactoryPageOutline,
  change: Walkthrough | null,
  onIntent?: (intent: ComponentIntent) => void,
): Pick<OutlineSectionsProps, "entries" | "block" | "openFile"> {
  const run = task.factoryRun
  const block = (_ref: string, title: string): ReactNode => {
    const view = task.pageBlocks?.find(
      (each) => each.surface === surface && each.title === title,
    )?.view
    return view === undefined || view.data === null ? null : (
      <LiveComponent
        section={view}
        theme={live?.theme === "dark" ? "dark" : "light"}
        approvalActive={approvalActive}
        componentKind="plan-block"
        {...(onIntent === undefined ? {} : { onIntent })}
        {...(run ? { scope: { projectId: run.projectId, checkoutId: run.checkoutId } } : {})}
        {...(run ? { runId: run.runId } : {})}
      />
    )
  }
  // Once merged the code stays in the pull request, as on Verify.
  const open = mode === "live" && task.pullRequest?.state !== "merged" ? change : null
  const changed = new Set(
    [
      ...(open?.slices ?? []).flatMap(({ files }) => files),
      ...(open?.decided ?? []),
      ...(open?.fixes ?? []),
    ].map(({ path }) => path),
  )
  return {
    entries: anchoredEntries(entries, sections),
    block,
    openFile: (path) =>
      changed.has(path) ? () => openReviewWorkspace(task.id, { file: path }) : undefined,
  }
}
