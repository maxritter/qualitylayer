import {
  ClockIcon,
  FileIcon,
  FileTextIcon,
  FolderIcon,
  GitCommitHorizontalIcon,
  ShapesIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import type {
  ArtifactHistoryList,
  HistoryEntry,
  LastingArtifact,
  TaskMark,
} from "../../core/artifact/format.ts"
import { agoPhrase, type Query } from "../hooks.ts"
import { LoadingLines } from "../kit/LoadingState.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import type { ProjectFacts } from "../sidebar/project-model.ts"
import { changingByTask, pagesWord, stepWord } from "./model.ts"
import { TaskMarkDot } from "./TaskMark.tsx"

const WAIT_WORDS: Record<TaskMark["state"], string> = {
  you: "waits for you",
  work: "working now",
  quiet: "quiet",
  stop: "stopped",
}

// ---------------------------------------------------------------- Activity

function Being({
  artifact,
  onOpenTask,
}: {
  artifact: LastingArtifact
  onOpenTask: (task: TaskMark, draftFile: string | null) => void
}) {
  const tasks = changingByTask(artifact.changing)
  const n = tasks.length
  return (
    <section className="ds-rsec" aria-label="Being changed" data-testid="being-changed">
      <h3 className="ds-rh">
        <span>Being changed</span>
        <span className="ds-rn">
          {n === 0 ? "no open tasks" : `${n} ${n === 1 ? "task" : "tasks"}`}
        </span>
      </h3>
      {n === 0 ? <p className="ds-quiet">No open task is changing it.</p> : null}
      {tasks.map((c) => (
        <div key={c.task.id} className="ds-ev lb-ev" data-testid="changing-task">
          <TaskMarkDot state={c.task.state} />
          <span className="ds-tt">{c.task.title}</span>
          <span className="ds-ew">{stepWord(c.task.step)}</span>
          <span className="ds-es">
            {c.pages.length > 0 ? (
              <>
                Changes{" "}
                <span className="ds-pgs">
                  {c.pages.map((p) => (
                    <span key={p} className="ds-pgc">
                      {artifact.pages.find((x) => x.page === p)?.title ?? p}
                    </span>
                  ))}
                </span>
              </>
            ) : (
              "Changes nothing yet"
            )}{" "}
            · {WAIT_WORDS[c.task.state]}
          </span>
          <span className="lb-ev-drafts">
            {c.drafts.map((d) => (
              <button
                key={d.name}
                type="button"
                className="q-link"
                aria-label={`Open draft ${d.name}`}
                title={d.name}
                onClick={() => onOpenTask(c.task, d.file)}
              >
                Open draft
              </button>
            ))}
            {c.drafts.length === 0 ? (
              <button type="button" className="q-link" onClick={() => onOpenTask(c.task, null)}>
                Open the task
              </button>
            ) : null}
          </span>
        </div>
      ))}
    </section>
  )
}

/**
 * A commit's message as a person reads it beside its task: without the `artifact:` prefix the workflow
 * writes, and without the task's own title in brackets, which the line already names.
 */
export function shortSubject(subject: string, task?: { title: string }): string {
  let text = subject.replace(/^artifact:\s*/i, "")
  if (task !== undefined) {
    const tail = ` (${task.title})`
    if (text.endsWith(tail)) text = text.slice(0, -tail.length)
  }
  return text.trim() === "" ? subject : text
}

function Revision({ entry }: { entry: HistoryEntry }) {
  const message = shortSubject(entry.subject, entry.task)
  return (
    <div className="ds-ev" data-testid="artifact-change">
      <i className="ds-rev" aria-hidden="true" />
      <span className="ds-tt">{entry.task !== undefined ? entry.task.title : message}</span>
      <span className="ds-ew">{agoPhrase(entry.at)}</span>
      <span className="ds-es">
        {entry.task !== undefined ? <>{message} · </> : null}
        <code className="ds-sha">{entry.sha.slice(0, 7)}</code>
      </span>
    </div>
  )
}

export function ActivityTab({
  artifact,
  history,
  onOpenTask,
}: {
  artifact: LastingArtifact
  history: Query<ArtifactHistoryList | null>
  onOpenTask: (task: TaskMark, draftFile: string | null) => void
}) {
  const list = history.data
  return (
    <div className="ds-activity">
      <Being artifact={artifact} onOpenTask={onOpenTask} />
      <section className="ds-rsec" aria-label="Changes" data-testid="artifact-changes">
        <h3 className="ds-rh">
          <span>Changes</span>
          <span className="ds-rn">every revision</span>
        </h3>
        {list === null ? (
          history.error !== null ? (
            <p className="ds-quiet" role="alert">
              The history could not be read: {history.error.message}
            </p>
          ) : (
            <LoadingLines label="Opening the history" />
          )
        ) : list.entries.length === 0 ? (
          <p className="ds-quiet">Nothing has been committed to it yet.</p>
        ) : (
          list.entries.map((entry) => <Revision key={entry.sha} entry={entry} />)
        )}
        {list?.truncated === true ? <p className="ds-quiet">Older changes are in git.</p> : null}
      </section>
    </div>
  )
}

// ---------------------------------------------------------------- Details

/** One Details row: its mark, its words as a tooltip and for a screen reader, then what it says. */
function IconFact({
  icon: Icon,
  term,
  tip,
  children,
}: {
  icon: typeof ClockIcon
  term: string
  /** The longer wording; the term when absent. */
  tip?: string
  children: ReactNode
}) {
  return (
    <div className="ds-irow" title={tip ?? term}>
      <Icon aria-hidden="true" className="ds-irow-i" />
      <dt className="sr-only">{term}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="ds-fact">
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  )
}

const stamp = (at: number) =>
  Number.isFinite(at) && at > 0 ? new Date(at).toLocaleString() : "not recorded"

export function LastingDetails({
  artifact,
  alsoIn,
  where,
  onStopShowing,
  onOpenTask,
}: {
  artifact: LastingArtifact
  alsoIn: ProjectFacts[]
  where: string
  /** Remove its listing from one of those projects; the artifact stays where it is. */
  onStopShowing?: (project: ProjectFacts) => void
  onOpenTask?: (id: string) => void
}) {
  const change = artifact.lastChange
  const newest = Math.max(artifact.updated, change?.at ?? 0)
  const message = change ? shortSubject(change.subject, change.task) : ""
  return (
    <dl className="ds-facts ds-ifacts" data-testid="artifact-details">
      <IconFact
        icon={ClockIcon}
        term="Updated"
        tip={`File updated ${stamp(artifact.updated)}${change ? `. Latest committed change ${stamp(change.at)}.` : "."}`}
      >
        {Number.isFinite(newest) && newest > 0 ? (
          <time dateTime={new Date(newest).toISOString()}>{agoPhrase(newest)}</time>
        ) : (
          "Not recorded."
        )}
      </IconFact>
      <IconFact icon={GitCommitHorizontalIcon} term="Latest committed change">
        {change ? (
          <>
            <code className="ds-sha">{change.sha.slice(0, 7)}</code>
            {/* Non-breaking: the fact's flex row trims plain spaces at an item's edges. */}
            <span className="ds-dim">{" · "}</span>
            {change.task && onOpenTask ? (
              <button
                type="button"
                className="q-link ds-ilink"
                title={`Open ${change.task.title}`}
                onClick={() => onOpenTask(change.task?.id ?? "")}
              >
                {message}
              </button>
            ) : (
              <span className="ds-dim">{message}</span>
            )}
          </>
        ) : (
          <span className="ds-dim">No committed changes recorded.</span>
        )}
      </IconFact>
      <IconFact icon={FileTextIcon} term="What it shows">
        {artifact.purpose === "" ? "Not written yet." : artifact.purpose}
      </IconFact>
      <IconFact icon={FileIcon} term={pagesWord(artifact.pages.length)}>
        <span className="ds-pgs">
          {artifact.pages.map((p) => (
            <span key={p.file} className="ds-pgc">
              {p.title}
            </span>
          ))}
        </span>
      </IconFact>
      <IconFact icon={FolderIcon} term="Where its files are" tip={`${artifact.folder}: ${where}`}>
        <code>{artifact.folder}</code>
      </IconFact>
      {alsoIn.length > 0 ? (
        <div className="ds-irow" title="Also shown in">
          <ShapesIcon aria-hidden="true" className="ds-irow-i" />
          <dt className="sr-only">Also in</dt>
          <dd>
            <span className="ds-alsos">
              {alsoIn.map((p) => (
                <span key={p.id} className="ds-also" data-testid="artifact-also-in">
                  <ProjectTile letters={p.letters} color={p.color} size="row" label={p.label} />
                  {p.label}
                  {onStopShowing !== undefined ? (
                    <button
                      type="button"
                      className="q-link ds-also-stop"
                      aria-label={`Stop showing it in ${p.label}`}
                      onClick={() => onStopShowing(p)}
                    >
                      Stop showing
                    </button>
                  ) : null}
                </span>
              ))}
            </span>
          </dd>
        </div>
      ) : null}
    </dl>
  )
}

export function PersonalDetails({
  title,
  purpose,
  file,
}: {
  title: string
  purpose: string
  file: string
}) {
  return (
    <dl className="ds-facts ds-grid" data-testid="artifact-details">
      <Fact term="Name">{title}</Fact>
      <Fact term="What it shows">{purpose === "" ? "Not written yet." : purpose}</Fact>
      <Fact term="Where it is">
        <code>{file}</code>
        <span className="ds-dim"> Only on this computer; git does not see it.</span>
      </Fact>
    </dl>
  )
}
