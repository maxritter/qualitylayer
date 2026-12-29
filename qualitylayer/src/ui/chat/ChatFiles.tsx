// A file saved in a Chat, read in the place of its conversation under the Markdown tab.

import { FileTextIcon } from "lucide-react"
import { parseArtifactReference } from "../../core/artifact/reference.ts"
import type { Api, TaskDetail } from "../api.ts"
import { DocReader } from "../reader/DocReader.tsx"
import { Segmented } from "../Segmented.tsx"
import type { ChatDocumentState } from "./ChatPageDialogs.tsx"
import "../docs/step-files.css"

export function ChatFiles({
  document,
  files,
  task,
  api,
  theme,
  onOpen,
}: {
  document: ChatDocumentState
  /** Every file saved in this Chat. */
  files: readonly string[]
  task: TaskDetail
  api: Api
  theme: string
  onOpen: (name: string) => void
}) {
  return (
    <section className="rw-place sf-chat" aria-label={document.name} data-testid="chat-file">
      {files.length > 1 ? (
        <div className="sf-bar">
          <Segmented
            value={document.name}
            options={files.map((name) => ({
              id: name,
              label: name,
              icon: <FileTextIcon aria-hidden="true" />,
            }))}
            onChange={onOpen}
            label="File"
            size="sm"
          />
        </div>
      ) : null}
      {document.error ? (
        <p role="alert" className="sf-none">
          {document.error}
        </p>
      ) : document.markdown === undefined ? (
        <p role="status" className="sf-none">
          Opening the file…
        </p>
      ) : (
        <DocReader
          markdown={document.markdown}
          theme={theme}
          unfolded
          inBar
          loadArtifact={(name) => {
            const ref = parseArtifactReference(name)
            const scope = ref?.scope ?? "task"
            const id = scope === "project" ? task.project : task.id
            return api.artifactPage({ scope, id }, ref?.file ?? name)
          }}
        />
      )}
    </section>
  )
}
