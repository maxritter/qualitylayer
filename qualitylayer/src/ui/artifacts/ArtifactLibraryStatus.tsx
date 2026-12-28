import { useState } from "react"
import { toast } from "sonner"
import type { LastingArtifact } from "../../core/artifact/format.ts"
import { ApiError } from "../api.ts"
import { LoadingState } from "../kit/LoadingState.tsx"
import type { ProjectFacts } from "../sidebar/project-model.ts"
import { ArtifactOpeningBar } from "./ArtifactViewerShell.tsx"
import type { originOf } from "./origin.ts"
import type { LastingViewerProps, useLastingArtifact } from "./useLastingArtifact.tsx"

export function useLibraryRestore(
  props: LastingViewerProps,
  entry: LastingArtifact | undefined,
  facts: ProjectFacts,
) {
  const [restoring, setRestoring] = useState(false)
  const restore = async () => {
    if (!entry?.managerRevision || restoring) return
    setRestoring(true)
    try {
      await props.api.manageLibraryArtifact(props.route.project, props.name, {
        action: "restore",
        expected: entry.managerRevision,
      })
      toast.success(`Restored “${entry.title}” to the ${facts.label} Library.`)
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setRestoring(false)
      props.overview.reload()
    }
  }
  return { restoring, restore }
}

type Restore = ReturnType<typeof useLibraryRestore>
type LibraryData = ReturnType<typeof useLastingArtifact>

function DeletedArtifactNotice({
  entry,
  state,
  from,
  backToTask,
  back,
}: {
  entry: LastingArtifact
  state: Restore
  from: ReturnType<typeof originOf>
  backToTask(): void
  back(): void
}) {
  const changing = [...new Set(entry.changing.map((change) => change.task.title))].join(" and ")
  return (
    <div className="ds-state ds-open-state lib-gone" role="status" data-testid="artifact-deleted">
      <h2>“{entry.title}” was deleted from the Library</h2>
      <p>
        Its folder <code>{entry.folder}</code> is kept, so Restore brings it back with its pages and
        history.{changing ? ` ${changing} still draft on it.` : ""}
      </p>
      <div className="lib-acts">
        <button
          type="button"
          className="q-btn sm primary"
          disabled={state.restoring || !entry.managerRevision}
          onClick={() => void state.restore()}
        >
          {state.restoring ? "Restoring…" : `Restore “${entry.title}”`}
        </button>
        {from ? (
          <button type="button" className="q-btn sm" onClick={backToTask}>
            Back to {from.title}
          </button>
        ) : null}
        <button type="button" className="q-btn sm" onClick={back}>
          Back to Artifacts
        </button>
      </div>
    </div>
  )
}

export function ArtifactLibraryStatus({
  props,
  data,
  state,
  toolbar,
  from,
  backToTask,
  back,
}: {
  props: LastingViewerProps
  data: LibraryData
  state: Restore
  toolbar: HTMLElement | null
  from: ReturnType<typeof originOf>
  backToTask(): void
  back(): void
}) {
  const { entry, lookup, owner, facts } = data
  if (entry?.deletedAt !== undefined)
    return (
      <DeletedArtifactNotice
        entry={entry}
        state={state}
        from={from}
        backToTask={backToTask}
        back={back}
      />
    )
  const opening =
    props.overview.data === null &&
    lookup.data === null &&
    !(lookup.error instanceof ApiError && lookup.error.status === 404)
  const missing =
    owner === undefined && props.overview.data !== null
      ? "That project is not on this list."
      : `${props.name} is not a lasting artifact of ${facts.label} any more.`
  return (
    <>
      <ArtifactOpeningBar host={toolbar} name={props.name} facts={facts} onBack={back} />
      {opening ? (
        <LoadingState
          kind="artifact"
          what="Opening the artifact"
          error={lookup.error}
          failedTitle="This artifact didn't open"
          onRetry={lookup.reload}
          back={{ label: "Back to Artifacts", onClick: back }}
        />
      ) : (
        <div className="ds-state ds-open-state" data-testid="artifact-missing">
          <p>{missing}</p>
          <button type="button" className="q-btn sm" onClick={back}>
            Back to Artifacts
          </button>
        </div>
      )}
    </>
  )
}

export function ArchivedArtifactNotice({
  entry,
  state,
}: {
  entry: LastingArtifact
  state: Restore
}) {
  if (entry.archivedAt === undefined) return null
  return (
    <div className="lib-banner" role="status" data-testid="artifact-archived">
      <span>
        <b>Archived.</b> It's hidden from the Library; tasks that use it still open it here. Restore
        it to start new work on it.
      </span>
      <button
        type="button"
        className="q-btn sm"
        disabled={state.restoring || !entry.managerRevision}
        onClick={() => void state.restore()}
      >
        {state.restoring ? "Restoring…" : "Restore"}
      </button>
    </div>
  )
}
