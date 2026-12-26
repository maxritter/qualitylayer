// Library links to a shared page use its first draft as the entry point. When several tasks change that
// page, the person chooses the draft to review before the page is shown.

import { useState } from "react"
import type { Artifact } from "../../core/artifact/format.ts"
import type { LastingArtifact, TaskDetail } from "../api.ts"
import { conflictPages } from "../artifacts/model-rows.ts"
import type { TaskArtifactState } from "./task-artifacts.ts"
import type { TaskLasting } from "./task-lasting.ts"

type Change = LastingArtifact["changing"][number]

/** The drafts that change a page this one changes too, when this one is the page's entry point. */
function draftsOfSharedPages(
  base: LastingArtifact | undefined,
  task: TaskDetail,
  artifact: Artifact | null,
): { shared: string[]; options: Change[] } {
  const first = base?.changing[0]
  const isEntry = first?.task.id === task.id && first.draft === artifact?.name
  if (!base || !first || !isEntry) return { shared: [], options: [] }
  const shared = conflictPages(base).filter((page) => first.pages.includes(page))
  const options = base.changing.filter((change) =>
    change.pages.some((page) => shared.includes(page)),
  )
  return { shared, options }
}

export function useDraftChoice(args: {
  task: TaskDetail
  file: string
  artifact: Artifact | null
  base: LastingArtifact | undefined
  list: TaskArtifactState["list"]
  lasting: TaskLasting
  /** Opens another task's draft; absent where the draft was named, so nothing is left to choose. */
  chooseDraft: ((task: string, file: string) => void) | undefined
}) {
  const { task, file, artifact, base, list, lasting, chooseDraft } = args
  const [chosen, setChosen] = useState<string>()
  const { shared, options } = draftsOfSharedPages(base, task, artifact)
  const identity = JSON.stringify([task.id, file, shared, options.map((option) => option.task.id)])
  if (!chooseDraft) return { resolving: false, choice: null }
  const listLoading = !list.data && list.loading
  const baseLoading = artifact?.draftOn && !lasting.query.data && lasting.query.loading
  const choose = (option: Change) => {
    if (option === base?.changing[0]) setChosen(identity)
    else chooseDraft(option.task.id, option.file)
  }
  return {
    resolving: Boolean(listLoading || baseLoading),
    choice: options.length > 1 && chosen !== identity ? { shared, options, choose } : null,
  }
}

export function DraftChoice({
  shared,
  options,
  choose,
  onOpenBase,
}: NonNullable<ReturnType<typeof useDraftChoice>["choice"]> & { onOpenBase: () => void }) {
  return (
    <section className="mx-auto my-12 grid w-full max-w-2xl gap-3 p-5" aria-label="Choose a draft">
      <h2 className="break-all text-lg font-semibold">{shared.join(", ")}</h2>
      <p className="text-sm text-muted-foreground">
        {options.length} tasks change the same page. Choose a draft to review.
      </p>
      {options.map((option) => (
        <div
          key={option.task.id + option.file}
          className="flex items-center justify-between gap-4 border-t border-line py-3"
        >
          <div className="min-w-0 break-words">
            <strong>{option.task.title}</strong>
            <p className="text-xs text-muted-foreground">{option.pages.join(", ")}</p>
          </div>
          <button
            type="button"
            className="q-btn sm shrink-0"
            aria-label={`Open draft for ${option.task.title}`}
            onClick={() => choose(option)}
          >
            Open draft
          </button>
        </div>
      ))}
      <button type="button" className="q-btn quiet sm justify-self-start" onClick={onOpenBase}>
        Open in Library
      </button>
    </section>
  )
}
