// Copy, Duplicate, and "Also show" dialog for LibraryActions.

import { CopyIcon, LinkIcon, ShapesIcon } from "lucide-react"
import { useId, useState } from "react"
import { toast } from "sonner"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { focusOpened } from "@/components/ui/first-focus"
import { type LastingArtifact, lastingDoc } from "../../core/artifact/format.ts"
import type { Api } from "../api.ts"
import type { Route } from "../hooks.ts"
import { InfoHint } from "../kit/InfoHint.tsx"
import { ModelPick } from "../ModelPick.tsx"
import { Segmented } from "../Segmented.tsx"
import type { LibraryProject } from "./LibraryActions.tsx"
import { LibraryProblem, libraryErrorMessage } from "./LibraryDialogs.tsx"
import { artifactSlug } from "./NewArtifactDialog.tsx"

const labelOf = (projects: LibraryProject[], id: string) =>
  projects.find((p) => p.id === id)?.label ?? id

function copyModeHint(
  mode: "copy" | "also",
  listed: boolean,
  targetLabel: string,
  ownerLabel: string,
): string {
  if (mode === "copy")
    return `In ${targetLabel}: a separate artifact with its own history from today.`
  if (listed) return `It already shows in ${targetLabel}.`
  return `In ${targetLabel}: one artifact listed in both. Opening it there opens the ${ownerLabel} artifact.`
}

function copySubmitLabel(
  busy: boolean,
  hasProblem: boolean,
  mode: "copy" | "also",
  same: boolean,
): string {
  if (busy) return "Working…"
  if (hasProblem) return "Try again"
  if (mode === "also") return "Show it there"
  return same ? "Duplicate" : "Copy"
}

function nextCopyTitle(next: string, owner: string, current: string, original: string): string {
  if (next === owner && current === original) return `${original} copy`
  if (next !== owner && current === `${original} copy`) return original
  return current
}

async function performCopyAction(params: {
  api: Api
  artifact: LastingArtifact
  owner: string
  ownerLabel: string
  target: string
  targetLabel: string
  mode: "copy" | "also"
  same: boolean
  slug: string
  title: string
  purpose: string
  revision: string
  reload: () => void
  go: (route: Route) => void
}): Promise<void> {
  if (params.mode === "also") {
    await params.api.alsoShowArtifact(params.target, `${params.owner}:${params.artifact.name}`)
    params.reload()
    toast.success(
      `“${params.artifact.title}” now also shows in ${params.targetLabel}. It opens the ${params.ownerLabel} artifact; nothing was copied.`,
    )
    return
  }
  const done = await params.api.manageLibraryArtifact(params.owner, params.artifact.name, {
    action: "copy",
    expected: params.revision,
    project: params.target,
    name: params.slug,
    title: params.title.trim(),
    purpose: params.purpose.trim(),
  })
  params.reload()
  const message = params.same
    ? `Duplicated as “${params.title.trim()}”. The original is unchanged.`
    : `Copied to ${params.targetLabel} as “${params.title.trim()}”. The original is unchanged.`
  toast.success(message, {
    action: {
      label: "Open",
      onClick: () =>
        params.go({
          view: "artifact",
          project: params.target,
          file: lastingDoc(done.name, params.artifact.entry),
        }),
    },
  })
}

export function CopyDialog({
  api,
  artifact,
  owner,
  projects,
  initialTarget,
  reload,
  go,
  onClose,
}: {
  api: Api
  artifact: LastingArtifact
  owner: string
  projects: LibraryProject[]
  initialTarget: string
  reload: () => void
  go: (route: Route) => void
  onClose: () => void
}) {
  const [target, setTarget] = useState(initialTarget)
  const [kind, setKind] = useState<"copy" | "also">("copy")
  const [title, setTitle] = useState(
    initialTarget === owner ? `${artifact.title} copy` : artifact.title,
  )
  const [purpose, setPurpose] = useState(artifact.purpose)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const ids = { title: useId(), purpose: useId(), problem: useId() }
  const same = target === owner
  const listed = artifact.alsoIn.includes(target)
  const mode = same ? "copy" : kind
  const slug = artifactSlug(title)
  const modeReady = mode === "also" ? !listed : slug !== "" && title.trim() !== ""
  const ready = !busy && artifact.managerRevision !== undefined && modeReady
  const ownerLabel = labelOf(projects, owner)
  const targetLabel = labelOf(projects, target)
  const isDuplicateTitle = initialTarget === owner && same

  const pick = (next: string) => {
    setTarget(next)
    setProblem(null)
    setTitle((current) => nextCopyTitle(next, owner, current, artifact.title))
  }

  const submit = async () => {
    if (!ready || artifact.managerRevision === undefined) return
    setBusy(true)
    setProblem(null)
    try {
      await performCopyAction({
        api,
        artifact,
        owner,
        ownerLabel,
        target,
        targetLabel,
        mode,
        same,
        slug,
        title,
        purpose,
        revision: artifact.managerRevision,
        reload,
        go,
      })
      onClose()
    } catch (cause) {
      setProblem(libraryErrorMessage(cause))
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => (next || busy ? undefined : onClose())}>
      <DialogContent className="ds-new" data-testid="library-copy">
        <DialogHeader>
          <div className="lib-title-row">
            <DialogTitle>
              {isDuplicateTitle
                ? `Duplicate “${artifact.title}”`
                : `Copy or show “${artifact.title}” elsewhere`}
            </DialogTitle>
            {isDuplicateTitle ? null : (
              <InfoHint
                text={`Moving isn't offered: its history and the tasks that draft on it belong to ${ownerLabel}. To move it, copy it, then archive the original.`}
              />
            )}
          </div>
        </DialogHeader>
        <form
          className="ds-new-form"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <div className="ds-field">
            Project
            <ModelPick
              look="row"
              label="Project"
              value={target}
              onChange={pick}
              options={projects.map((p) => ({
                id: p.id,
                name: p.label,
                icon: <ShapesIcon />,
                ...(p.id === owner ? { note: "where it lives" } : {}),
              }))}
            />
          </div>
          {same ? null : (
            <div className="ds-field lib-kind">
              How
              <Segmented
                label="How"
                value={mode}
                onChange={setKind}
                options={[
                  { id: "copy", label: "Copy", icon: <CopyIcon /> },
                  { id: "also", label: "Also show", icon: <LinkIcon /> },
                ]}
              />
              <span className="ds-hint" data-testid="library-copy-line">
                {copyModeHint(mode, listed, targetLabel, ownerLabel)}
              </span>
            </div>
          )}
          {mode === "copy" ? (
            <>
              <label className="ds-field" htmlFor={ids.title}>
                Name of the copy
                <input
                  id={ids.title}
                  type="text"
                  value={title}
                  maxLength={120}
                  autoComplete="off"
                  ref={focusOpened}
                  title={`${targetLabel} › .qualitylayer/artifacts/${slug || "<name>"}/`}
                  aria-describedby={ids.problem}
                  aria-invalid={problem !== null}
                  onChange={(e) => {
                    setTitle(e.target.value)
                    setProblem(null)
                  }}
                />
              </label>
              <label className="ds-field" htmlFor={ids.purpose}>
                What it shows
                <input
                  id={ids.purpose}
                  type="text"
                  value={purpose}
                  maxLength={600}
                  autoComplete="off"
                  onChange={(e) => setPurpose(e.target.value)}
                />
              </label>
            </>
          ) : null}
          <LibraryProblem id={ids.problem} problem={problem} reload={reload} />
          <DialogFooter>
            <button type="button" className="q-btn" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="q-btn primary" disabled={!ready} aria-busy={busy}>
              {copySubmitLabel(busy, problem !== null, mode, same)}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
