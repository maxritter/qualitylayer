import type { ReactNode } from "react"
import { AGENT_NAMES, isNativeAgent } from "../../core/agents/ids.ts"
import type { ArtifactAttribution, ArtifactHistory } from "../../core/artifact/workspace.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { LoadingLines } from "../kit/LoadingState.tsx"

export function ArtifactFact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="ds-fact">
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function ArtifactTime({ at }: { at: number }) {
  return Number.isFinite(at) && at > 0 ? (
    <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleString()}</time>
  ) : (
    <>Not recorded.</>
  )
}

type TaskOpener = ((id: string) => void) | undefined

function RecordedTask({
  task,
  onOpenTask,
}: {
  task: NonNullable<ArtifactAttribution["task"]>
  onOpenTask: TaskOpener
}) {
  if (!onOpenTask) return task.title
  return (
    <button type="button" className="q-link" onClick={() => onOpenTask(task.id)}>
      {task.title}
    </button>
  )
}

/** The task and the session a version came from; nothing where neither was recorded. */
export function Recorder({
  recordedBy,
  onOpenTask,
}: {
  recordedBy?: ArtifactAttribution
  onOpenTask?: TaskOpener
}) {
  const { task, session } = recordedBy ?? {}
  if (!task && !session) return null
  return (
    <span className="ds-dim ds-recorder">
      {task ? <RecordedTask task={task} onOpenTask={onOpenTask} /> : null}
      {task && session ? <br /> : null}
      {session ? (
        <>
          {isNativeAgent(session.agent) ? AGENT_NAMES[session.agent] : "Agent"} ·{" "}
          <code title={session.id}>{session.id}</code>
        </>
      ) : null}
    </span>
  )
}

export const actionWord = (action: string) =>
  ({
    saved: "Saved",
    restored: "Restored",
    shown: "Shown",
    changed: "Changed",
    save: "Saved",
    write: "Source before edit",
    metadata: "Source before details change",
    copy: "Source before copy",
    rename: "Source before rename",
    delete: "Source before deletion",
    restore: "Source before restoration",
  })[action] ?? "Snapshot"

function RecordedVersions({
  history,
  last,
  currentMatches,
  onOpenTask,
  file,
}: {
  history: ArtifactHistory
  last: ArtifactHistory["revisions"][number] | undefined
  currentMatches: boolean
  onOpenTask?: (id: string) => void
  file?: string
}) {
  return (
    <div className="ds-fact ds-provenance-history">
      <dt className="sr-only">History</dt>
      <dd>
        {history.revisions.length ? (
          <Disclosure
            className="ds-history-fold"
            head="History"
            count={history.revisions.length}
            countLabel={`${history.revisions.length} ${history.revisions.length === 1 ? "snapshot" : "snapshots"}`}
          >
            <dl className="ds-facts ds-grid ds-history-facts">
              <ArtifactFact term="Last recorded edit">
                {last ? (
                  <>
                    <ArtifactTime at={last.at} />
                    <Recorder recordedBy={last.recordedBy} onOpenTask={onOpenTask} />
                  </>
                ) : (
                  "No edits recorded."
                )}
              </ArtifactFact>
              {history.current ? (
                <ArtifactFact term="Current source">
                  <span className="ds-dim">
                    {currentMatches
                      ? "The current source matches this recorded edit."
                      : "The current editor was not recorded. File time can also change when an artifact is shown."}
                  </span>
                </ArtifactFact>
              ) : null}
            </dl>
            <ol className="dm-history">
              {history.revisions.map((r) => (
                <li key={r.id}>
                  <span>
                    {actionWord(r.action)} · <ArtifactTime at={r.at} />
                  </span>
                  <Recorder recordedBy={r.recordedBy} onOpenTask={onOpenTask} />
                  {r.action === "shown" ? (
                    <p className="ds-dim ds-history-preview">
                      {file ? (
                        <>
                          History of <code>{file}</code>.{" "}
                        </>
                      ) : null}
                      A preview snapshot; it does not identify the editor.
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
            <p className="ds-dim ds-history-retention">
              The newest 60 snapshots per task or project stay on this computer.
            </p>
          </Disclosure>
        ) : (
          <span className="ds-dim">No edits recorded.</span>
        )}
      </dd>
    </div>
  )
}

export function ArtifactProvenance({
  history,
  loading,
  error,
  onOpenTask,
  file,
  between = null,
}: {
  history?: ArtifactHistory | null
  loading?: boolean
  error?: string | null
  onOpenTask?: (id: string) => void
  file?: string
  /** Facts drawn after Updated and before the History fold, which closes the list. */
  between?: ReactNode
}) {
  if (error)
    return (
      <>
        {between}
        <ArtifactFact term="Recorded history">
          <span role="alert">History could not be read: {error}</span>
        </ArtifactFact>
      </>
    )
  if (!history)
    return (
      <>
        {between}
        <ArtifactFact term="Recorded history">
          {loading ? (
            <LoadingLines label="Opening the history" />
          ) : (
            <span>History is unavailable in this App connection.</span>
          )}
        </ArtifactFact>
      </>
    )
  const edits = history.revisions.filter((r) => r.action === "saved" || r.action === "restored")
  const last = edits[0]
  const currentMatches = last !== undefined && last.revision === history.current?.revision
  return (
    <>
      <ArtifactFact term="Updated">
        <ArtifactTime at={history.current?.updated ?? 0} />
        {!currentMatches ? (
          <span className="ds-note">Editor not recorded for this version.</span>
        ) : null}
      </ArtifactFact>
      {between}
      <RecordedVersions
        history={history}
        last={last}
        currentMatches={currentMatches}
        onOpenTask={onOpenTask}
        file={file}
      />
    </>
  )
}
