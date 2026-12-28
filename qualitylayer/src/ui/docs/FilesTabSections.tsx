import {
  ChevronDownIcon,
  ChevronRightIcon,
  FileCodeIcon,
  ImageIcon,
  LayoutTemplateIcon,
  LockIcon,
  SplineIcon,
} from "lucide-react"
import type { Artifact } from "../../core/artifact/format.ts"
import { agentFileOf, NAMES, type TaskFile } from "../../core/docs/names.ts"
import { FLOW_STEPS } from "../../core/flow.ts"
import type { Api, TaskDetail } from "../api.ts"
import { planningOver } from "../artifact/TaskArtifact.tsx"
import { DocPathChip, fullPathOf } from "../DocPathChip.tsx"
import { type Who, WhoMark } from "../kit/WhoMark.tsx"
import { offersHostActions } from "../machines/framed.ts"
import { agentInfo } from "../model.ts"
import { FileActions } from "../sidebar/FileActions.tsx"
import { useSavePage } from "../steps/stop/save-page.tsx"
import { type DocumentRow, type DocumentState, writtenCount } from "./document-states.ts"
import { setDocumentFullSize, setDocumentRecord } from "./mode.ts"
import { StepPageRow } from "./StepPageRow.tsx"

/** The Plan's agents' file, listed in the Files tab beside the Plan. */
const PLAN_AGENTS = agentFileOf("plan")

/** The mark in front of a document's step: who has the file, or that it is not there yet. */
const DOCUMENT_MARK: Record<DocumentState, Who> = {
  "not yet": "todo",
  "started early": "agent",
  "being written": "agent",
  "your turn": "you",
  stopped: "stop",
  done: "done",
}

export type FilesTabApi = Pick<Api, "openFile" | "taskArtifacts" | "taskRecords"> &
  Partial<
    Pick<
      Api,
      "changes" | "config" | "putConfig" | "openIn" | "evidence" | "keepArtifact" | "projects"
    >
  >

function DocumentStepRow({
  task,
  row,
  label,
  selectedName,
  recordPath,
  api,
  onCopy,
  onOpenFile,
}: {
  task: TaskDetail
  row: DocumentRow
  label: string
  selectedName: string | undefined
  recordPath: string | null
  api?: FilesTabApi | undefined
  onCopy?: ((text: string, note: string) => void) | undefined
  onOpenFile: (file: TaskFile) => void
}) {
  const { step, file, state } = row
  const mark = <WhoMark who={DOCUMENT_MARK[state]} running={state === "being written"} />
  if (file === undefined || !file.exists) {
    return (
      <li>
        <div
          className="ir-doc-step off"
          data-testid="document-row"
          data-step={step}
          data-state={state}
          aria-disabled="true"
        >
          {mark}
          <span className="ir-doc-step-l">
            <b className="ir-doc-step-t">{label}</b>
          </span>
          <small className="ir-doc-step-k">{state}</small>
        </div>
      </li>
    )
  }
  const active = selectedName === file.name && recordPath === null
  return (
    <li
      data-file={file.name}
      className="ir-doc-entry"
      data-selected={active || undefined}
      data-state={state}
      data-testid={active ? "selected-file-path" : undefined}
    >
      <button
        type="button"
        className="ir-doc-step"
        data-testid="document-row"
        data-step={step}
        data-state={state}
        aria-current={active ? "page" : undefined}
        aria-label={`${label} ${file.name}`}
        title={fullPathOf(task, file.name)}
        onClick={() => onOpenFile(file)}
      >
        {mark}
        <span className="ir-doc-step-l">
          <b className="ir-doc-step-t">{label}</b>
          <span>{file.name}</span>
        </span>
      </button>
      {active && api && onCopy ? (
        <FileActions detail={task} file={file} api={api} onCopy={onCopy} compact />
      ) : null}
      {/* The filled mark says done; a state word appears only while the file runs, waits or stopped. */}
      {state === "done" ? null : <small className="ir-doc-step-k">{state}</small>}
    </li>
  )
}

function OriginalPlanRow({
  task,
  original,
  selectedName,
  onOpen,
}: {
  task: TaskDetail
  original: NonNullable<TaskDetail["original"]>
  selectedName: string | undefined
  onOpen: (view: string) => void
}) {
  return (
    <li className="ir-doc-entry" data-file={original.file}>
      <button
        type="button"
        className="ir-doc-step"
        data-testid="original-row"
        aria-current={selectedName === original.file ? "page" : undefined}
        aria-label={`Original plan ${original.file}, read-only`}
        title={`${fullPathOf(task, original.file)} · kept exactly as given`}
        onClick={() => onOpen(original.file)}
      >
        <LockIcon size={12} aria-hidden="true" />
        <span className="ir-doc-step-l">
          <b className="ir-doc-step-t">Original plan</b>
          <span>{original.file}</span>
        </span>
      </button>
      <small className="ir-doc-step-k">{original.intact ? "read-only" : "changed"}</small>
    </li>
  )
}

function BuildContextDetails({
  task,
  support,
  selectedName,
  api,
  onOpen,
}: {
  task: TaskDetail
  support: NonNullable<TaskDetail["support"]>
  selectedName: string | undefined
  api?: FilesTabApi | undefined
  onOpen: (view: string) => void
}) {
  const assets = offersHostActions() ? support.assets : []
  return (
    <details className="ir-files-support" data-testid="build-context">
      <summary>
        <ChevronRightIcon size={13} aria-hidden="true" className="ir-files-support-chev" />
        <span>Build context</span>
        <small>
          {support.assets.length > 0
            ? `notes · ${support.assets.length} ${support.assets.length === 1 ? "picture" : "pictures"}`
            : "for agents"}
        </small>
      </summary>
      <ol className="ir-docs-steps">
        <li className="ir-doc-entry" data-file={PLAN_AGENTS}>
          {support.context === "written" ? (
            <button
              type="button"
              className="ir-doc-step"
              data-testid="support-row"
              aria-current={selectedName === PLAN_AGENTS ? "page" : undefined}
              aria-label={`Plan context ${PLAN_AGENTS}, read-only`}
              title={`${fullPathOf(task, PLAN_AGENTS)} · notes for the build; the Plan is the agreement`}
              onClick={() => onOpen(PLAN_AGENTS)}
            >
              <FileCodeIcon size={12} aria-hidden="true" />
              <span className="ir-doc-step-l">
                <b className="ir-doc-step-t">Plan context</b>
                <span>{PLAN_AGENTS}</span>
              </span>
            </button>
          ) : (
            <div
              className="ir-doc-step off"
              data-testid="support-row"
              aria-disabled="true"
              title="The planner writes it before the Plan is ready to approve"
            >
              <FileCodeIcon size={12} aria-hidden="true" />
              <span className="ir-doc-step-l">
                <b className="ir-doc-step-t">Plan context</b>
                <span>{PLAN_AGENTS}</span>
              </span>
              <small className="ir-doc-step-k">not written yet</small>
            </div>
          )}
        </li>
        {assets.map((file) => (
          <li key={file} className="ir-doc-entry" data-file={file}>
            <button
              type="button"
              className="ir-doc-step"
              data-testid="support-picture"
              aria-label={`Show the Plan's picture ${file} in its folder`}
              title={`${fullPathOf(task, file)} · linked from ${NAMES.plan}`}
              onClick={() => void api?.openFile(task.id, file, "reveal")}
            >
              <ImageIcon size={12} aria-hidden="true" />
              <span className="ir-doc-step-l">
                <b className="ir-doc-step-t">Plan picture</b>
                <span>{file}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </details>
  )
}

export function FilesDocumentsSection({
  task,
  earlierDocs,
  documents,
  selectedName,
  recordPath,
  api,
  onCopy,
  onOpen,
  onOpenFile,
}: {
  task: TaskDetail
  earlierDocs: TaskDetail["docs"] | null
  documents: DocumentRow[]
  selectedName: string | undefined
  recordPath: string | null
  api?: FilesTabApi | undefined
  onCopy?: ((text: string, note: string) => void) | undefined
  onOpen: (view: string) => void
  onOpenFile: (file: TaskFile) => void
}) {
  const saving = useSavePage(task, api)
  return (
    <div className="ir-files-groups" data-testid="documents">
      {saving.dialog}
      <h3>
        <span>Documents</span>
        <span>
          {earlierDocs !== null
            ? `${earlierDocs.length}`
            : `${writtenCount(documents)} of ${documents.length}`}
        </span>
      </h3>
      <ol className="ir-docs-steps">
        {(earlierDocs ?? []).map((doc) => {
          const active = selectedName === doc.name && recordPath === null
          // Many earlier files have no name but their file's.
          const names = [...new Set([doc.label, doc.name])]
          return (
            <li
              key={doc.name}
              data-file={doc.name}
              className="ir-doc-entry"
              data-selected={active || undefined}
            >
              <button
                type="button"
                className="ir-doc-step"
                data-testid="document-row"
                aria-current={active ? "page" : undefined}
                aria-label={names.join(" ")}
                title={fullPathOf(task, doc.name)}
                onClick={() => {
                  setDocumentRecord(null)
                  onOpen(doc.name)
                  setDocumentFullSize(true)
                }}
              >
                <span className="ir-doc-step-l">
                  <b className="ir-doc-step-t">{doc.label}</b>
                  {names.slice(1).map((name) => (
                    <span key={name}>{name}</span>
                  ))}
                </span>
              </button>
            </li>
          )
        })}
        {(earlierDocs !== null ? [] : documents).flatMap((row) => {
          const label = FLOW_STEPS.find((s) => s.id === row.step)?.label ?? row.step
          const stepRow = (
            <DocumentStepRow
              key={row.step}
              task={task}
              row={row}
              label={label}
              selectedName={selectedName}
              recordPath={recordPath}
              api={api}
              onCopy={onCopy}
              onOpenFile={onOpenFile}
            />
          )
          const pageRow = (
            <StepPageRow
              key={`${row.step}-page`}
              task={task}
              row={row}
              label={label}
              api={api}
              onCopy={onCopy}
              onSave={saving.save}
              onOpen={onOpen}
            />
          )
          return row.step === "plan" && task.original
            ? [
                stepRow,
                pageRow,
                <OriginalPlanRow
                  key="original"
                  task={task}
                  original={task.original}
                  selectedName={selectedName}
                  onOpen={onOpen}
                />,
              ]
            : [stepRow, pageRow]
        })}
      </ol>
      {task.support ? (
        <BuildContextDetails
          task={task}
          support={task.support}
          selectedName={selectedName}
          api={api}
          onOpen={onOpen}
        />
      ) : null}
    </div>
  )
}

function ArtifactRow({
  artifact,
  active,
  onOpen,
}: {
  artifact: Artifact
  active: boolean
  onOpen: (file: string) => void
}) {
  const label =
    artifact.pages !== undefined
      ? artifact.name
      : artifact.file.replace(/^.*\//, "").replace(/\.html$/, "")
  const comments = artifact.comments
    ? `${artifact.comments} ${artifact.comments === 1 ? "comment" : "comments"}`
    : ""
  const KindIcon = artifact.file.endsWith(".mmd")
    ? SplineIcon
    : artifact.file.endsWith(".html")
      ? LayoutTemplateIcon
      : ImageIcon
  return (
    <button
      type="button"
      className="ir-file-row"
      title={`${artifact.title} · ${artifact.file}`}
      aria-current={active ? "page" : undefined}
      onClick={() => {
        setDocumentRecord(null)
        onOpen(artifact.file)
      }}
    >
      <KindIcon size={13} aria-hidden="true" />
      <span>{label}</span>
      <small>{comments}</small>
    </button>
  )
}

export function FilesArtifactsSection({
  task,
  view,
  all,
  allArtifacts,
  onShowAll,
  onOpen,
}: {
  task: TaskDetail
  view: string
  all: readonly Artifact[]
  allArtifacts: boolean
  onShowAll: () => void
  onOpen: (view: string) => void
}) {
  const shown = allArtifacts || all.length <= 6 ? all : all.slice(0, 5)
  const countLabel = all.length ? all.length : planningOver(task) ? "none" : "none yet"
  return (
    <section>
      <h3>
        <span>Artifacts</span>
        <span>{countLabel}</span>
      </h3>
      {shown.map((artifact) => (
        <ArtifactRow
          key={artifact.file}
          artifact={artifact}
          active={view === artifact.file}
          onOpen={onOpen}
        />
      ))}
      {shown.length < all.length ? (
        <button type="button" className="ir-file-row" onClick={onShowAll}>
          <ChevronDownIcon size={13} aria-hidden="true" />
          <span>{all.length - shown.length} more</span>
        </button>
      ) : null}
      {all.length === 0 ? (
        <p className="ir-doc-note">
          {planningOver(task) ? "No artifacts." : "Mockups and diagrams appear here."}
        </p>
      ) : null}
    </section>
  )
}

export function SelectedFilePath({
  task,
  view,
  selectedName,
  selectedFile,
  full,
  api,
  onCopy,
  onOpen,
}: {
  task: TaskDetail
  view: string
  selectedName: string
  selectedFile: TaskFile | TaskDetail["docs"][number] | undefined
  full: string
  api?: FilesTabApi | undefined
  onCopy?: ((text: string, note: string) => void) | undefined
  onOpen: (view: string) => void
}) {
  return (
    <section aria-label="Open file" data-testid="open-file">
      <h3>
        <span>Open file</span>
      </h3>
      <div className="ir-file-path" data-testid="selected-file-path">
        <code title={full}>{selectedName}</code>
        {api && onCopy ? (
          <div className="rs-acts">
            <FileActions
              detail={task}
              file={selectedFile ?? { name: selectedName, exists: true }}
              api={api}
              onCopy={onCopy}
              openable={/\.(md|txt)$/i.test(selectedName)}
            />
            <DocPathChip
              detail={task}
              view={view}
              agent={task.session ? agentInfo(task.session.agent).name : null}
              api={api}
              onCopy={onCopy}
              onOpen={onOpen}
              compact
            />
          </div>
        ) : null}
      </div>
    </section>
  )
}
