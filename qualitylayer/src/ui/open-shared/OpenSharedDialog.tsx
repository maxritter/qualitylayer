// Open shared: a link or an HTML file from somebody else. First what it is, then what it is for: a task
// that builds from it goes on in New task, a version of something here takes its place there, and
// anything can be kept as an artifact of a project.

import { HistoryIcon } from "lucide-react"
import { type RefObject, useCallback, useEffect, useRef, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { OpenedShare, SharePreview } from "../../core/share/types.ts"
import type { Project } from "../api.ts"
import { openSharedApi } from "../api-share.ts"
import { firstTarget } from "../new-task-state.ts"
import type { ProjectFolderApi, ProjectTarget } from "../ProjectPicker.tsx"
import { Placement } from "./Placement.tsx"
import { PurposeChoice } from "./PurposeChoice.tsx"
import {
  copyProject,
  firstPurpose,
  type Purpose,
  purposeOptions,
  standsWords,
  takers,
} from "./purpose.ts"
import { ReadingState, SharedFacts } from "./SharedParts.tsx"
import { SourceField } from "./SourceField.tsx"
import { isPlan, type SharedPage, sharedPage, sourceText } from "./shared-page.ts"
import { useFileDrop } from "./use-file-drop.ts"
import { useOpening } from "./use-opening.ts"
import {
  type OpenSharedApi,
  type SharedReading,
  type SharedSource,
  useLinkField,
  useReading,
} from "./use-reading.ts"
import "../project-picker.css"

/**
 * A dropped file, a pasted link, or a page New task had: `purpose` is what it is wanted for there, and
 * `task` the copy it is to go into (`TaskCopy.id`).
 */
export type OpenSharedStart =
  | { file: File }
  | { text: string }
  | { page: SharedPage; purpose?: Purpose; task?: string }

export type OpenSharedProps = {
  projects: Project[]
  /** Where it goes unless the person picks another; the one a copy is in already comes first. */
  project: string | undefined
  start?: OpenSharedStart
  folderApi?: ProjectFolderApi | undefined
  canChoose: boolean
  api?: OpenSharedApi
  anchor: RefObject<HTMLElement | null>
  /** A task starts from it: New task goes on. */
  onStart: (page: SharedPage, target: ProjectTarget | null) => void
  onOpened: (opened: OpenedShare) => void
  onClose: () => void
}

type OpeningProps = {
  preview: SharePreview
  source: SharedSource
  props: OpenSharedProps
  api: OpenSharedApi
}

function useTarget(preview: SharePreview, { projects, project }: OpenSharedProps) {
  return useState<ProjectTarget | null>(() =>
    firstTarget(projects, copyProject(preview, project) ?? project, null),
  )
}

/** What New task wanted with this page; another page read here since is a question of its own. */
const wantedFor = ({ ticket }: SharePreview, start: OpenSharedStart | undefined) =>
  start && "page" in start && start.page.preview.ticket === ticket ? start : undefined

function Opening({ preview, source, props, api }: OpeningProps) {
  const { projects, project, start, folderApi, canChoose, onStart, onOpened } = props
  const wanted = wantedFor(preview, start)
  const [purpose, setPurpose] = useState<Purpose>(wanted?.purpose ?? firstPurpose(preview, project))
  const [target, setTarget] = useTarget(preview, props)
  const [chosen, setChosen] = useState(wanted?.task)
  const tasks = takers(preview, project)
  const task = tasks.find(({ id }) => id === chosen) ?? tasks[0]
  const opening = useOpening(api, preview.ticket, onOpened)
  const stands = standsWords(preview, project, task)
  return (
    <>
      <SharedFacts preview={preview} picture />
      {stands ? (
        <p className="os-hint" data-testid="shared-stands">
          <HistoryIcon aria-hidden="true" />
          {stands}
        </p>
      ) : null}
      <PurposeChoice
        options={purposeOptions(preview, task)}
        plan={isPlan(preview)}
        value={purpose}
        disabled={opening.busy}
        onChange={setPurpose}
      />
      <Placement
        {...{ preview, purpose, projects, folderApi, canChoose, target, tasks, task, opening }}
        onTarget={setTarget}
        onTask={setChosen}
        onStart={() =>
          void opening.run(async () => onStart(await sharedPage(api, preview, source), target))
        }
        onOpened={onOpened}
      />
    </>
  )
}

const nameOf = ({ source }: SharedReading): string | null =>
  source !== null && "file" in source ? source.file.name : null

function firstText(start: OpenSharedStart | undefined): string {
  if (start === undefined || "file" in start) return ""
  return "page" in start ? sourceText(start.page.source) : start.text
}

/** The link or the file, and how reading it goes. */
function useSource(api: OpenSharedApi, start: OpenSharedStart | undefined) {
  const [before] = useState(() => (start && "page" in start ? start.page : undefined))
  const shared = useReading(api, before)
  const { read } = shared
  const [text, setText] = useState(() => firstText(start))
  useLinkField(text, shared, { strict: true, known: before !== undefined })
  const readFile = useCallback(
    (file: File) => {
      setText("")
      void read({ file })
    },
    [read],
  )
  const first = useRef(start)
  useEffect(() => {
    if (first.current && "file" in first.current) readFile(first.current.file)
  }, [readFile])
  return { shared, text, setText, readFile }
}

export function OpenSharedDialog(props: OpenSharedProps) {
  const { start, api = openSharedApi, anchor, onClose } = props
  const { shared, text, setText, readFile } = useSource(api, start)
  const { reading, source } = shared
  const { over, drop } = useFileDrop(readFile)
  const went = useRef(false)
  const onward: OpenSharedProps = {
    ...props,
    onStart: (page, target) => {
      went.current = true
      props.onStart(page, target)
    },
    onOpened: (opened) => {
      went.current = true
      props.onOpened(opened)
    },
  }
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        className="os-dialog"
        data-testid="open-shared"
        data-drop={over || undefined}
        // New task or the opened page takes the focus; only a plain close gives it back.
        finalFocus={() => (went.current ? false : (anchor.current ?? true))}
        {...drop}
      >
        <DialogTitle>Open shared</DialogTitle>
        <DialogDescription className="sr-only">
          Paste a link or choose an HTML file that somebody shared with you.
        </DialogDescription>
        <SourceField text={text} fileName={nameOf(shared)} onText={setText} onFile={readFile} />
        <ReadingState shared={shared} />
        {reading.at === "read" && source !== null ? (
          <Opening
            key={reading.preview.ticket}
            {...{ preview: reading.preview, source, props: onward, api }}
          />
        ) : null}
        {reading.at === "none" ? (
          <p className="os-hint">
            A design, a plan, a result or any HTML page. You can also drop the file here.
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
