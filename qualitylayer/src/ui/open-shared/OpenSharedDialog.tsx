// Open shared: a link or an HTML file from somebody else. First what it is, then where it goes: a Plan
// starts a task through New task, anything can be kept as an artifact of a project.

import { CopyIcon, FileUpIcon, HistoryIcon, ListChecksIcon, ShapesIcon } from "lucide-react"
import { type RefObject, useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { KnownShare, OpenedShare, SharePreview } from "../../core/share/types.ts"
import type { Project } from "../api.ts"
import { openSharedApi } from "../api-share.ts"
import { firstTarget } from "../new-task-state.ts"
import { type ProjectFolderApi, ProjectPicker, type ProjectTarget } from "../ProjectPicker.tsx"
import { Segmented } from "../Segmented.tsx"
import { shareProblem } from "../share-words.ts"
import { copyHere, copyWords, firstVersion, overCopy, type Version, type Way } from "./copies.ts"
import { ReadingState, SharedFacts } from "./SharedParts.tsx"
import { useFileDrop } from "./use-file-drop.ts"
import { type OpenSharedApi, type SharedReading, useLinkField, useReading } from "./use-reading.ts"
import "../project-picker.css"

/** A shared plan with what New task shows of it. */
export type SharedPlan = { file: File; preview: SharePreview }

export type OpenSharedProps = {
  projects: Project[]
  /** Where it goes unless the person picks another; the one a copy is in already comes first. */
  project: string | undefined
  /** A file that was dropped on the page behind, or a link New task found to be no plan. */
  start?: { file: File } | { text: string }
  folderApi?: ProjectFolderApi | undefined
  canChoose: boolean
  api?: OpenSharedApi
  anchor: RefObject<HTMLElement | null>
  onPlan: (plan: SharedPlan, target: ProjectTarget | null) => void
  onOpened: (opened: OpenedShare) => void
  onClose: () => void
}

function SourceField({
  text,
  fileName,
  onText,
  onFile,
}: {
  text: string
  fileName: string | null
  onText: (text: string) => void
  onFile: (file: File) => void
}) {
  const picker = useRef<HTMLInputElement | null>(null)
  return (
    <div className="os-field">
      <input
        type="text"
        className="os-mono"
        aria-label="Link"
        placeholder={fileName ?? "Paste a link"}
        data-file={fileName !== null || undefined}
        value={text}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onText(event.target.value)}
        onPaste={(event) => {
          // Share copies the link and its password on two lines; a field keeps one.
          const pasted = event.clipboardData.getData("text/plain")
          if (!pasted.includes("\n")) return
          event.preventDefault()
          onText(pasted.trim())
        }}
      />
      <Button variant="outline" size="sm" onClick={() => picker.current?.click()}>
        <FileUpIcon aria-hidden="true" />
        Choose HTML file
      </Button>
      <input
        ref={picker}
        type="file"
        accept=".html,.htm,text/html"
        hidden
        data-testid="shared-file"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) onFile(file)
        }}
      />
    </div>
  )
}

function VersionChoice({
  copy,
  version,
  disabled,
  onChange,
}: {
  copy: KnownShare
  version: Version
  disabled: boolean
  onChange: (version: Version) => void
}) {
  return (
    <div className="os-version" data-testid="shared-version">
      <Segmented
        size="md"
        label="New version or separate copy"
        value={version}
        options={[
          {
            id: "new",
            label: `New version of ${copy.title}`,
            icon: <HistoryIcon aria-hidden="true" />,
            hint: `New version of ${copy.title}`,
            disabled,
          },
          { id: "copy", label: "Separate copy", icon: <CopyIcon aria-hidden="true" />, disabled },
        ]}
        onChange={onChange}
      />
      <p className="os-hint">{copyWords(copy, version)}</p>
    </div>
  )
}

/** Where it goes, and over which copy there. */
function usePlacing(preview: SharePreview, props: OpenSharedProps) {
  const { projects, project } = props
  const isPlan = preview.ways.includes("plan")
  const [target, setTarget] = useState<ProjectTarget | null>(() => {
    const here = preview.known.some((each) => each.project === project)
    return firstTarget(projects, here ? project : (preview.known[0]?.project ?? project), null)
  })
  const [chosen, setChosen] = useState<Version | null>(null)
  const id = target?.project.id
  const planCopy = isPlan ? copyHere(preview, id, "plan") : undefined
  const pageCopy = copyHere(preview, id, "page")
  const copy = planCopy ?? pageCopy
  const version = chosen ?? firstVersion(copy)
  const overOf = (way: Way) => {
    const over = way === "plan" ? planCopy : pageCopy
    return over && version === "new" ? { over: overCopy(over) } : {}
  }
  return { isPlan, target, setTarget, copy, planCopy, version, setChosen, overOf }
}

type Placing = ReturnType<typeof usePlacing>

function footLine({ isPlan, target, planCopy, version }: Placing): string | null {
  if (target === null) return "Choose the project it goes to."
  if (!isPlan) return null
  return planCopy && version === "new"
    ? "Its task at Plan takes this version. You approve it yourself."
    : "A new task at Plan. You approve it yourself."
}

function Actions({
  placing,
  blocked,
  busy,
  onOpen,
}: {
  placing: Placing
  blocked: boolean
  busy: Way | null
  onOpen: (way: Way) => void
}) {
  const { isPlan, planCopy, copy, version } = placing
  const updates = planCopy !== undefined && version === "new"
  const keeps = !isPlan && copy !== undefined && version === "new"
  const go = (way: Way) => () => {
    if (!blocked && busy === null) onOpen(way)
  }
  return (
    <div className="os-actions">
      <Button
        variant={isPlan ? "outline" : "default"}
        aria-disabled={blocked || busy !== null}
        aria-busy={busy === "page"}
        onClick={go("page")}
      >
        <ShapesIcon aria-hidden="true" />
        {keeps ? "Save as new version" : "Save as artifact"}
      </Button>
      {isPlan ? (
        <Button
          aria-disabled={blocked || busy !== null}
          aria-busy={busy === "plan"}
          onClick={go("plan")}
        >
          <ListChecksIcon aria-hidden="true" />
          {updates ? "Update the task" : "Start from this plan"}
        </Button>
      ) : null}
    </div>
  )
}

function Opening({ preview, props }: { preview: SharePreview; props: OpenSharedProps }) {
  const { projects, folderApi, canChoose, onPlan, onOpened, api = openSharedApi } = props
  const placing = usePlacing(preview, props)
  const [choosing, setChoosing] = useState(false)
  const [busy, setBusy] = useState<Way | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const { target } = placing
  const open = async (as: Way) => {
    const { ticket } = preview
    const over = placing.overOf(as)
    setBusy(as)
    setProblem(null)
    try {
      // A new task needs its agent and factory, so New task takes the plan on.
      if (as === "plan" && !over.over) {
        onPlan({ file: await api.planFile(ticket), preview }, target)
        return
      }
      if (target) onOpened(await api.open({ ticket, project: target.project.id, as, ...over }))
    } catch (cause) {
      setProblem(shareProblem(cause, "Opening it took too long. Try again."))
      setBusy(null)
    }
  }
  return (
    <>
      <ProjectPicker
        label="Project"
        projects={projects}
        value={target}
        onChange={placing.setTarget}
        {...(folderApi ? { api: folderApi } : {})}
        canChoose={canChoose}
        disabled={busy !== null}
        onBusy={setChoosing}
      />
      {placing.copy ? (
        <VersionChoice
          copy={placing.copy}
          version={placing.version}
          disabled={busy !== null}
          onChange={placing.setChosen}
        />
      ) : null}
      {problem ? (
        <p className="os-problem" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="os-foot">
        <p className="os-hint">{footLine(placing)}</p>
        <Actions
          placing={placing}
          blocked={choosing || target === null || target.available === false}
          busy={busy}
          onOpen={(way) => void open(way)}
        />
      </div>
    </>
  )
}

const nameOf = ({ source }: SharedReading): string | null =>
  source !== null && "file" in source ? source.file.name : null

export function OpenSharedDialog(props: OpenSharedProps) {
  const { start, api = openSharedApi, anchor, onClose } = props
  const shared = useReading(api)
  const { reading, read } = shared
  const [text, setText] = useState(start && "text" in start ? start.text : "")
  useLinkField(text, shared, { strict: true })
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
  const { over, drop } = useFileDrop(readFile)
  const went = useRef(false)
  const onward: OpenSharedProps = {
    ...props,
    onPlan: (plan, target) => {
      went.current = true
      props.onPlan(plan, target)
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
        {reading.at === "read" ? (
          <>
            <SharedFacts preview={reading.preview} />
            <Opening key={reading.preview.ticket} preview={reading.preview} props={onward} />
          </>
        ) : null}
        {reading.at === "none" ? (
          <p className="os-hint">
            A Plan, a result or an artifact somebody shared from QualityLayer. You can also drop the
            file here.
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
