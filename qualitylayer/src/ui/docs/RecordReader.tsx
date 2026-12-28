import { routeHash, useQuery } from "../hooks.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { DocReader } from "../reader/DocReader.tsx"
import { terminalText } from "../reader/terminal-text.ts"
import { BarFact, useBarReading } from "../shell/bar-slots.tsx"
import { MemoryRecord } from "./MemoryRecord.tsx"
import { setDocumentRecord, setRecordFocus } from "./mode.ts"
import { generatedSections, RecordDocument } from "./RecordDocument.tsx"

// The Memory record's path (core/memory-activity.ts), named here because the browser bundle takes no core file that reads disk.
const MEMORY_RECORD = "memory-activity.md"

function TextRecord({ surface, path }: { surface: TaskSurfaceProps; path: string }) {
  const record = useQuery(
    () => surface.api.record(surface.task.id, path),
    [surface.task.id, path, surface.version],
  )
  return record.error ? (
    <p role="alert">
      {record.error.message}
      <button type="button" className="q-link" onClick={record.reload}>
        Try again
      </button>
    </p>
  ) : record.data === null ? (
    <p>Reading the record…</p>
  ) : (
    <>
      {/\.md$/i.test(path) ? (
        // A record that holds sections QualityLayer wrote (the pull request's body) is read with
        // its outline, those sections tagged; any other record reads as it always has.
        generatedSections(record.data).size > 0 ? (
          <RecordDocument
            markdown={record.data}
            path={path}
            theme={surface.theme}
            loadArtifact={(name) => surface.api.artifact(surface.task.id, name)}
          />
        ) : (
          <DocReader
            markdown={record.data}
            theme={surface.theme}
            unfolded
            inBar
            loadArtifact={(name) => surface.api.artifact(surface.task.id, name)}
          />
        )
      ) : (
        <pre>{terminalText(record.data)}</pre>
      )}
      {record.data.length >= 200000 ? (
        <p className="ir-doc-note">
          Showing up to 200,000 characters. Open the file in your editor to read the whole record.
        </p>
      ) : null}
    </>
  )
}

/** A record of the agents' work in the page's place: the task's first row names it and leads back. */
export function RecordReader({ surface, path }: { surface: TaskSurfaceProps; path: string }) {
  useBarReading({
    name: path,
    back: {
      label: "the step",
      onClick: () => {
        setDocumentRecord(null)
        setRecordFocus({ taskId: surface.task.id, path })
        surface.onSidebar("files")
      },
    },
  })
  return (
    <section
      className="ir-record-reader"
      aria-label="Read-only agent record"
      data-testid="record-reader"
    >
      <BarFact id="read-only" rank={0} words="Read only" />
      {path === MEMORY_RECORD ? (
        // The Markdown reader strips internal links, so this record draws its own lessons by name.
        <MemoryRecord
          api={surface.api.memory}
          project={surface.task.project}
          task={surface.task.slug}
          version={surface.version}
          onOpenLesson={(project, lesson) => {
            window.location.hash = routeHash({
              view: "settings",
              tab: "memory",
              memoryProject: project,
              memoryLesson: lesson,
            })
          }}
        />
      ) : (
        <TextRecord surface={surface} path={path} />
      )}
    </section>
  )
}
