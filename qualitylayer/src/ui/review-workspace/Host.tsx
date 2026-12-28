// The task page's holder of its code. It reads the change once for everything that names it
// (useTaskCode.ts) and draws it in the page's place when anything asks for it (open.ts): its tab, a step,
// a Files row, a Conversation chip, ⌘K. What it opened stands still while agents write; the row above
// says when a newer version is there.

import { useCallback, useEffect, useMemo, useState } from "react"
import { findingFileStamp, findingRequest } from "../../core/review/line-drafts.ts"
import type { Walkthrough } from "../../core/review/walkthrough.ts"
import type { TaskDetail } from "../api.ts"
import { openInEditor, useEditor } from "../files/editor.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { offersHostActions } from "../machines/framed.ts"
import type { QuickAskMark } from "../quick-ask/store.ts"
import { stepIsWorking } from "../steps/readiness.ts"
import type { WalkthroughApi } from "../timeline/walkthrough-api.ts"
import { useFocusLayer } from "./focus.ts"
import { filesIn, findingsFor, NOTHING_NEWER, newerThan, takeFiles } from "./freshness.ts"
import { lineComments, lineDraftsAfter } from "./line-drafts.ts"
import { commentNotes, draftedNotes, findingNotes } from "./line-notes.ts"
import { finalReviewOpen, lineRoute, stopOpen } from "./line-route.ts"
import { closeCode, type OpenedCode, useOpenedCode } from "./open.ts"
import { type CodeMark, ReviewWorkspace } from "./ReviewWorkspace.tsx"
import { useShownCode } from "./shown-code.ts"
import { useTaskCodeRead } from "./useTaskCode.ts"

/** How the words on a marked line travel: kept for the decision, or stored and sent now. */
export type MarkRoute = Pick<QuickAskMark, "keep" | "send">

type Props = {
  task: TaskDetail
  api: WalkthroughApi
  /** Moves whenever the task's agents did something: the change is read again then. */
  activity: number
  reload: (() => void) | undefined
  /** Lines marked in the code: the quick field opens there. */
  onMark?: (mark: CodeMark, route: MarkRoute) => void
}

/** The code's place before there is a change to draw: it is being read, or could not be. */
function Opening({ reason, retry }: { reason: string | null; retry: () => void }) {
  const focus = useFocusLayer<HTMLElement>()
  return (
    <section
      ref={focus}
      tabIndex={-1}
      className="rw-place"
      aria-label="Review the code"
      data-testid="review-workspace"
    >
      {reason === null ? (
        <p className="rw-note" role="status">
          Reading the changes…
        </p>
      ) : (
        <div className="rw-note" role="alert">
          <h2>Couldn't load changes</h2>
          <p>Try again, or go back to a step.</p>
          <button type="button" className="rw-btn" onClick={retry}>
            Try again
          </button>
          <Disclosure head="Details">
            <p>{reason}</p>
          </Disclosure>
        </div>
      )}
    </section>
  )
}

type Finding = Parameters<NonNullable<Parameters<typeof ReviewWorkspace>[0]["onFinding"]>>[0]

async function recordFindingDecision(params: {
  api: WalkthroughApi
  task: TaskDetail
  change: Walkthrough
  finding: Finding
  kind: "adopted" | "dismissed"
  reason?: string
}): Promise<void> {
  const { api, task, change, finding, kind, reason } = params
  if (kind === "adopted") {
    const stamp = findingFileStamp(filesIn(change).find((item) => item.path === finding.file))
    await api.putComments(
      task.id,
      "final",
      lineDraftsAfter(task, { add: findingRequest(finding, stamp) }),
    )
  }
  await api.finding(task.id, finding.id, { kind, ...(reason !== undefined ? { reason } : {}) })
}

/** The change as it was opened, what is newer beside it, and the ways to take the newer one over. */
function useStillChange(latest: Walkthrough, refresh: () => void) {
  const [shown, setShown] = useState(latest)
  // Registered history and commits someone named never move.
  const fixed = shown.changeScope?.history !== undefined || shown.changeScope?.range !== undefined
  const newer = useMemo(
    () => (fixed ? NOTHING_NEWER : newerThan(shown, latest)),
    [fixed, shown, latest],
  )
  const take = useCallback(
    (paths: readonly string[]) => setShown((before) => takeFiles(before, latest, paths)),
    [latest],
  )
  const showNewest = useCallback(() => setShown(latest), [latest])
  return { shown, fixed, fresh: { newer, take, showNewest, refresh } }
}

function Workspace({
  task,
  api,
  reload,
  onMark,
  asked,
  latest,
  readAgain,
  onClose,
}: Omit<Props, "activity"> & {
  asked: OpenedCode
  latest: Walkthrough
  readAgain: () => void
  onClose: () => void
}) {
  const { editor } = useEditor(api)
  const { shown, fixed, fresh } = useStillChange(latest, readAgain)
  const shownCode = useShownCode()
  const deciding = !fixed && finalReviewOpen(task)
  const comments = useMemo(() => lineComments(task), [task])
  const { newer } = fresh
  const notes = useMemo(() => {
    const paths = filesIn(shown).map((file) => file.path)
    return [
      ...findingNotes(findingsFor(shown, latest, newer) ?? []),
      ...commentNotes(task),
      ...draftedNotes(task, paths),
    ]
  }, [shown, latest, newer, task])
  const range = shown.changeScope?.range
  const settled = () => {
    reload?.()
    readAgain()
  }
  const clearChanges = async () => {
    await api.clearTaskChanges?.(task.id)
    settled()
    onClose()
  }
  const removeComment = async (id: string) => {
    await api.putComments(task.id, "final", lineDraftsAfter(task, { remove: id }))
    reload?.()
  }

  return (
    <ReviewWorkspace
      taskId={task.id}
      view={shown}
      fresh={fresh}
      comments={comments}
      notes={notes}
      deciding={deciding}
      fixing={task.reviewOnly?.start?.mine !== false && stepIsWorking(task)}
      shown={shownCode}
      oneFile={!stopOpen(task) && ["implement", "verify"].includes(task.stage)}
      {...(!fixed && onMark
        ? {
            onMark: (mark: CodeMark) =>
              onMark(mark, lineRoute({ api, task, change: shown, mark, reload })),
          }
        : {})}
      loadDiff={(path, signal, revision, since) =>
        api.fileDiff(task.id, path, {
          signal,
          ...(revision && !since ? { revision } : {}),
          ...(range ? { checked: range } : {}),
          ...(since ? { since } : {}),
        })
      }
      loadSource={(request) => api.reviewFileSource(task.id, request, range)}
      {...(!fixed && offersHostActions()
        ? { open: { editor, run: (path: string) => void openInEditor(api, task.id, editor, path) } }
        : {})}
      {...(deciding
        ? {
            onFinding: (finding, kind, reason) =>
              recordFindingDecision({ api, task, change: shown, finding, kind, reason }).then(
                settled,
              ),
            onRemoveComment: removeComment,
          }
        : {})}
      file={asked.file}
      initialSlice={asked.slice}
      onClose={onClose}
      {...(!fixed && typeof api.clearTaskChanges === "function"
        ? { onClearChanges: clearChanges }
        : {})}
    />
  )
}

export function ReviewWorkspaceHost({
  activity,
  shown = "",
  ...page
}: Props & {
  /** Which page of the task is under the code: another one closes it. */
  shown?: string
}) {
  const { task, api } = page
  const [closed, setClosed] = useState(0)
  const code = useTaskCodeRead({ api, task, activity, marked: closed })
  const asked = useOpenedCode(task.id, shown)
  const open = asked !== null
  // Viewed marks were set in it: they are counted again once it closed.
  useEffect(() => {
    if (open) return () => setClosed((n) => n + 1)
  }, [open])
  if (asked === null) return null
  if (code.change === null)
    return <Opening reason={code.error?.message ?? null} retry={code.reload} />
  return (
    <Workspace
      key={asked.n}
      {...page}
      asked={asked}
      latest={code.change}
      readAgain={code.reload}
      onClose={closeCode}
    />
  )
}
