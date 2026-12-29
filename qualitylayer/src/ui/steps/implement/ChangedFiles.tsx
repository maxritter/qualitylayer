// The files the build changed so far, the largest change first: a row opens the code at that file.

import type { TaskDetail } from "../../api.ts"
import { splitPath } from "../../files/changes-card.ts"
import { FileIcon } from "../../kit/marks/index.ts"
import { listedFiles } from "../../review-workspace/code-change.ts"
import { openReviewWorkspace } from "../../review-workspace/open.ts"
import { useTaskCode } from "../../review-workspace/useTaskCode.ts"

type Counted = { additions: number | null; deletions: number | null }

const sizeOf = ({ additions, deletions }: Counted) => (additions ?? 0) + (deletions ?? 0)

function Size({ additions, deletions }: Counted) {
  return (
    <span className="bp-size">
      {additions ? <span className="bp-add">+{additions}</span> : null}
      {deletions ? <span className="bp-del">−{deletions}</span> : null}
    </span>
  )
}

export function ChangedFiles({ task, first }: { task: TaskDetail; first: number }) {
  const change = useTaskCode(task.id)?.change
  const files = change ? [...listedFiles(change)].sort((a, b) => sizeOf(b) - sizeOf(a)) : []
  if (files.length === 0) return null
  const sum = (of: keyof Counted) => files.reduce((all, file) => all + (file[of] ?? 0), 0)
  // One hidden file would cost more than it saves.
  const shown = files.length > first + 1 ? files.slice(0, first) : files
  return (
    <section className="bp-part" aria-label="Changed files" data-testid="build-files">
      <h3>
        Changed files <span className="bd-n">{files.length}</span>
        <Size additions={sum("additions")} deletions={sum("deletions")} />
      </h3>
      <ul className="bp-files">
        {shown.map((file) => {
          const { dir, name } = splitPath(file.path)
          return (
            <li key={file.path}>
              <button
                type="button"
                title={file.path}
                onClick={() => openReviewWorkspace(task.id, file.path)}
              >
                <FileIcon path={file.path} size={14} />
                <span className="bp-name">{name}</span>
                <span className="bp-dir">{dir.replace(/\/$/, "")}</span>
                <Size {...file} />
              </button>
            </li>
          )
        })}
      </ul>
      {shown.length < files.length ? (
        <button
          type="button"
          className="bp-more"
          data-testid="show-all"
          onClick={() => openReviewWorkspace(task.id)}
        >
          All {files.length} in Code
        </button>
      ) : null}
    </section>
  )
}
