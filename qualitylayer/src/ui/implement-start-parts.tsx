import { FileCodeIcon, FileTextIcon } from "lucide-react"
import { marked } from "marked"
import { useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { scrollStop } from "@/components/ui/scroll-stop"
import type { Artifact } from "../core/artifact/format.ts"
import { parseArtifactReference } from "../core/artifact/reference.ts"
import { agentFileOf, folderDoc } from "../core/docs/names.ts"
import type { TaskDetail } from "./api.ts"

export { BuildExplain, BuildRoleLine } from "./implement-start-explain.tsx"

export type BuildArtifacts = {
  data: readonly Artifact[] | null
  loading: boolean
  error: Error | null
  reload?: () => void
}

function collectBuildArtifactMap(
  state: BuildArtifacts | undefined,
  task: TaskDetail | null,
): Map<string, { title: string; referenced?: true }> {
  const files = new Map<string, { title: string; referenced?: true }>()
  for (const artifact of state?.data ?? []) {
    files.set(artifact.file, { title: artifact.title })
    for (const page of artifact.pages ?? []) files.set(page.file, { title: page.title })
  }
  const plan = task?.pages?.find((page) => page.step === "plan")
  const refs = (plan?.markers ?? [])
    .filter((marker) => marker.name === "artifact")
    .map((marker) => marker.args[0] ?? "")
  for (const token of marked.lexer(plan?.body ?? "")) {
    if (token.type === "code" && token.lang?.trim() === "artifact") refs.push(token.text.trim())
  }
  for (const ref of refs) {
    const parsed = parseArtifactReference(ref)
    if (parsed && !files.has(parsed.file)) {
      files.set(parsed.file, {
        title: parsed.file.split("/").at(-1) ?? parsed.file,
        referenced: true,
      })
    }
  }
  return files
}

function collectBuildTaskDocs(task: TaskDetail | null): TaskDetail["docs"] {
  const docs = new Map((task?.docs ?? []).filter((doc) => doc.exists).map((doc) => [doc.name, doc]))
  if (task?.original) {
    docs.set(task.original.file, {
      name: task.original.file,
      label: "Original plan",
      exists: true,
      status: task.original.intact ? "read-only" : "changed",
      approved: false,
    })
  }
  if (task?.support?.context === "written") {
    docs.set(agentFileOf("plan"), {
      name: agentFileOf("plan"),
      label: "Plan context",
      exists: true,
      status: "for the build",
      approved: false,
    })
  }
  const first = [folderDoc("plan"), agentFileOf("plan")]
  const rank = (name: string) => (first.indexOf(name) < 0 ? first.length : first.indexOf(name))
  return [...docs.values()].sort(
    (a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name),
  )
}

function BuildArtifactListBody({
  state,
  files,
}: {
  state?: BuildArtifacts
  files: Map<string, { title: string; referenced?: true }>
}) {
  if (state?.error) {
    return (
      <div role="alert">
        Could not read artifact files. {state.error.message}
        {state.reload ? (
          <button type="button" className="q-link" onClick={state.reload}>
            Try again
          </button>
        ) : null}
      </div>
    )
  }
  if (state?.loading && state.data === null) return <p role="status">Loading artifact files…</p>
  if (state?.data === null || state === undefined)
    return <p>Artifact files are not available in this view.</p>
  if (files.size === 0) return <p>No artifact files in this task.</p>
  return (
    <ul aria-label="Artifact files">
      {[...files].map(([file, row]) => (
        <li key={file} title={file} aria-label={`${row.title} · ${file}`}>
          <FileCodeIcon size={15} aria-hidden="true" />
          <span>
            <b title={row.title}>{row.title}</b>
            <small>{row.referenced ? "Referenced in Plan" : file.split("/").at(-1)}</small>
          </span>
        </li>
      ))}
    </ul>
  )
}

function BuildFilesSummary({
  orderedDocs,
  approved,
  state,
  artifactCount,
}: {
  orderedDocs: TaskDetail["docs"]
  approved: boolean
  state?: BuildArtifacts
  artifactCount: number
}) {
  const docLabel = (doc: TaskDetail["docs"][number]) =>
    doc.name === folderDoc("plan") && approved ? "Approved Plan" : doc.label
  return (
    <section className="q-start-files-summary" aria-label="Included documents">
      {orderedDocs.map((doc) => (
        <span key={doc.name} title={doc.name}>
          <FileTextIcon size={13} aria-hidden="true" />
          {docLabel(doc)}
        </span>
      ))}
      {state?.error ? (
        <span role="alert">Could not read artifact files.</span>
      ) : state?.loading && state.data === null ? (
        <span role="status">Loading artifact files…</span>
      ) : state?.data === null || state === undefined ? (
        <span>Artifact files unavailable</span>
      ) : (
        <span>
          {artifactCount} {artifactCount === 1 ? "artifact" : "artifacts"}
        </span>
      )}
    </section>
  )
}

export function BuildArtifactFiles({
  state,
  task,
  approved = false,
}: {
  state?: BuildArtifacts
  task: TaskDetail | null
  approved?: boolean
}) {
  const [open, setOpen] = useState(false)
  const files = collectBuildArtifactMap(state, task)
  const orderedDocs = collectBuildTaskDocs(task)
  const docLabel = (doc: TaskDetail["docs"][number]) =>
    doc.name === folderDoc("plan") && approved ? "Approved Plan" : doc.label
  const count = new Set([...orderedDocs.map((d) => d.name), ...files.keys()]).size
  return (
    <section className="q-start-artifacts" aria-label="Files for implementation">
      <div className="q-start-artifacts-head">
        <b>Files for implementation</b>
        <span className="q-start-files-actions">
          {state?.data && !state.error ? (
            <span data-testid="start-files-count">
              {count} {count === 1 ? "file" : "files"}
            </span>
          ) : null}
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger render={<button type="button" className="q-link" />}>
              View files
            </PopoverTrigger>
            <PopoverContent
              className="q-build-files-popover"
              align="end"
              aria-label="Files for implementation"
            >
              <b>Files for implementation</b>
              <section
                className="q-build-files-list"
                ref={scrollStop}
                aria-label="Implementation files"
              >
                {orderedDocs.length > 0 ? (
                  <ul aria-label="Task documents">
                    {orderedDocs.map((doc) => (
                      <li key={doc.name} title={doc.name}>
                        <FileTextIcon size={15} aria-hidden="true" />
                        <span>
                          <b>{docLabel(doc)}</b>
                          <small>{doc.name}</small>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <BuildArtifactListBody state={state} files={files} />
              </section>
            </PopoverContent>
          </Popover>
        </span>
      </div>
      <BuildFilesSummary
        orderedDocs={orderedDocs}
        approved={approved}
        state={state}
        artifactCount={files.size}
      />
    </section>
  )
}
