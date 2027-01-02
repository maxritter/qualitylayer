// "Is a newer version of…": pages that were shown under names of their own become earlier versions of this one.

import { useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import type { Artifact } from "../../core/artifact/format.ts"
import type { Api, ArtifactWhere } from "../api.ts"
import { artifactThumbUrl } from "../api-artifacts.ts"
import { agoPhrase, useQuery } from "../hooks.ts"
import type { Versions } from "./use-versions.ts"
import { VersionShot } from "./VersionMenu.tsx"

/** The pages that could be earlier versions: single ones beside this one, not newer than it. */
export const joinableTo = (file: string, artifacts: readonly Artifact[]): Artifact[] => {
  const own = artifacts.find((each) => each.file === file)
  if (!own || (own.pages?.length ?? 1) > 1) return []
  return artifacts
    .filter((each) => each.file !== file && (each.pages?.length ?? 1) === 1 && each.version)
    .filter((each) => each.updated <= own.updated)
    .sort((a, b) => a.updated - b.updated)
}

export function JoinDialog({
  title,
  place,
  api,
  where,
  choices,
  versions,
  onClose,
}: {
  title: string
  place: string
  api: Api
  where: ArtifactWhere
  choices: readonly Artifact[]
  versions: Versions
  onClose: () => void
}) {
  const [chosen, setChosen] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  // The list the viewer has comes without pictures.
  const pictures = useQuery(async () => {
    const task = where.scope === "task"
    const list = task
      ? (await api.taskArtifacts(where.id)).task
      : (await api.projectArtifacts(where.id)).artifacts
    return new Map(list.map(({ file, thumb }) => [file, thumb]))
  }, [api, where.scope, where.id])
  let count = 0
  const rows = choices.map((artifact) => {
    const on = chosen.includes(artifact.file)
    const first = count + 1
    if (on) count += artifact.version ?? 1
    const becomes = count > first ? `becomes v${first}–v${count}` : `becomes v${first}`
    return { artifact, on, words: on ? becomes : "stays apart" }
  })
  const pictureOf = (file: string) => {
    const thumb = pictures.data?.get(file)
    return thumb ? artifactThumbUrl(where, file, thumb) : null
  }
  const own = count + versions.list.length
  const join = async () => {
    setBusy(true)
    await versions.join([...chosen], own)
    onClose()
  }
  return (
    <Dialog open onOpenChange={(next) => (next || busy ? undefined : onClose())}>
      <DialogContent className="av-dialog sm:max-w-[520px]" data-testid="join-versions">
        <DialogHeader>
          <DialogTitle>{title} is a newer version of</DialogTitle>
          <DialogDescription>
            Pages from {place}, oldest first. Their comments come along.
          </DialogDescription>
        </DialogHeader>
        <div className="av-choices">
          {rows.map(({ artifact: { file, title: name, updated }, on, words }) => (
            <label key={file} className="av-choice">
              <input
                type="checkbox"
                checked={on}
                onChange={() =>
                  setChosen(on ? chosen.filter((each) => each !== file) : [...chosen, file])
                }
              />
              <VersionShot src={pictureOf(file)} />
              <span>
                <b>{name}</b>
                <small>{agoPhrase(updated)}</small>
              </span>
              <span className="av-tag">{words}</span>
            </label>
          ))}
        </div>
        <DialogFooter>
          <button type="button" className="q-btn ghost" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="q-btn primary"
            disabled={busy || chosen.length === 0}
            onClick={() => void join()}
          >
            Join as version {own}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
