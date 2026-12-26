// Recently deleted section rendered under Archived in ArtifactsPage.

import { ChevronRightIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { fullText } from "@/components/ui/cut-text"
import type { DeletedDraft } from "../../core/artifact/format.ts"
import type { Api } from "../api.ts"
import { agoPhrase } from "../hooks.ts"
import { type DeletedRow, LIBRARY_MORE } from "./model.ts"

/** The draft behind a row; null for a Library artifact. */
const draftOf = (row: DeletedRow): DeletedDraft | null =>
  "file" in row.artifact ? row.artifact : null

async function restoreDraft(api: Api, owner: string, draft: DeletedDraft, expected: string) {
  if (!api.artifactMutate)
    throw new Error("Open this project on its computer to restore the draft.")
  const { task, file } = draft
  await api.artifactMutate(
    task ? { scope: "task", id: task } : { scope: "project", id: owner },
    file,
    { action: "restoreDraft", expected },
  )
}

/** Brings the row back where it was; the words that say so. */
async function restoreRow(api: Api, row: DeletedRow, expected: string): Promise<string> {
  const { title } = row.artifact
  const draft = draftOf(row)
  if (draft) {
    await restoreDraft(api, row.owner, draft, expected)
    return `Restored “${title}”.`
  }
  await api.manageLibraryArtifact(row.owner, row.artifact.name, { action: "restore", expected })
  return `Restored “${title}” to the ${row.facts.label} Library.`
}

function useRestore(api: Api, row: DeletedRow, reload: () => void) {
  const [busy, setBusy] = useState(false)
  const expected = row.artifact.managerRevision
  const restore = async () => {
    if (busy || expected === undefined) return
    setBusy(true)
    try {
      toast.success(await restoreRow(api, row, expected))
      reload()
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : String(cause))
      reload()
      setBusy(false)
    }
  }
  return { busy, disabled: busy || expected === undefined, restore }
}

/** A Library artifact opens on its viewer; a draft has none to open. */
function DeletedTitle({ row, onOpen }: { row: DeletedRow; onOpen: (row: DeletedRow) => void }) {
  const { title } = row.artifact
  if (draftOf(row))
    return (
      <span className="lib-title" {...fullText(title)}>
        {title}
      </span>
    )
  return (
    <button
      type="button"
      className="lib-title"
      data-lib={`deleted:${row.key}`}
      {...fullText(title)}
      onClick={() => onOpen(row)}
    >
      {title}
    </button>
  )
}

/** After the project's name: the task a draft was made in. */
function draftPlace(draft: DeletedDraft | null): string {
  return draft ? ` · ${draft.task?.split("~").at(-1) ?? "Project draft"}` : ""
}

function DeletedLine({
  row,
  now,
  api,
  reload,
  onOpen,
}: {
  row: DeletedRow
  now: number
  api: Api
  reload: () => void
  onOpen: (row: DeletedRow) => void
}) {
  const { busy, disabled, restore } = useRestore(api, row, reload)
  return (
    <li className="lib-row" data-testid="deleted-row">
      <div className="lib-grid lib-deleted-grid">
        <span />
        <span className="lib-main">
          <DeletedTitle row={row} onOpen={onOpen} />
          <span className="lib-purpose">
            {row.facts.label}
            {draftPlace(draftOf(row))} · deleted {agoPhrase(row.artifact.deletedAt ?? now, now)}
          </span>
        </span>
        <span className="lib-act">
          <button
            type="button"
            className="q-btn sm"
            disabled={disabled}
            onClick={() => void restore()}
          >
            {busy ? "Restoring…" : "Restore"}
          </button>
        </span>
      </div>
    </li>
  )
}

/**
 * Recently deleted, folded under Archived: each deleted artifact under its owner, opening on its viewer's
 * Restore or restored here. Its folder, pages, comments and history were kept, so nothing is lost.
 */
export function RecentlyDeleted({
  rows,
  open,
  onToggle,
  shown,
  onMore,
  now,
  api,
  reload,
  onOpen,
}: {
  rows: DeletedRow[]
  open: boolean
  onToggle: () => void
  shown: number
  onMore: () => void
  now: number
  api: Api
  reload: () => void
  onOpen: (row: DeletedRow) => void
}) {
  const id = "lib-deleted-list"
  return (
    <section className="lib-deleted" data-testid="recently-deleted" aria-label="Recently deleted">
      <h2 className="lib-ph">
        <button
          type="button"
          className="lib-pt"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
        >
          <ChevronRightIcon aria-hidden="true" className="lib-chev size-[14px]" />
          <Trash2Icon aria-hidden="true" className="size-[14px]" />
          <span className="lib-pn">Recently deleted</span>
          <span className="lib-pc">{rows.length}</span>
        </button>
      </h2>
      {open ? (
        <div id={id}>
          <p className="lib-dim lib-deleted-note">
            A deleted artifact keeps its folder, pages, feedback and history. Restore brings it back
            to its project or task as it was.
          </p>
          <ul className="lib-rows">
            {rows.slice(0, shown).map((row) => (
              <DeletedLine
                key={row.key}
                row={row}
                now={now}
                api={api}
                reload={reload}
                onOpen={onOpen}
              />
            ))}
          </ul>
          {shown < rows.length ? (
            <button type="button" className="q-btn sm" onClick={onMore}>
              Show {Math.min(LIBRARY_MORE, rows.length - shown)} more deleted artifacts
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
