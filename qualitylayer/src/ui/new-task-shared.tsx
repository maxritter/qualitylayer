// New task from what somebody shared: chosen in Open shared, pasted as a link, or given as the HTML
// file. All three end the same way, with the page filled in and the words beside it kept. A plan is
// mapped onto the Plan; any other page is what the task builds from.

import { FilePlusIcon, HistoryIcon, ReplaceIcon, XIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { BUNDLE_TYPE, sharedIn } from "../core/share/link.ts"
import { openSharedApi } from "./api-share.ts"
import type { useNewTaskFields } from "./new-task-fields.ts"
import type { SecondPage } from "./new-task-second-page.ts"
import type { OpenSharedStart } from "./open-shared/OpenSharedDialog.tsx"
import { type TaskCopy, takers } from "./open-shared/purpose.ts"
import { ReadingState, SharedFacts } from "./open-shared/SharedParts.tsx"
import { isPlan, type SharedPage, sharedPage } from "./open-shared/shared-page.ts"
import { type SharedReading, useLinkField, useReading } from "./open-shared/use-reading.ts"
import { shareProblem } from "./share-words.ts"

type Fields = ReturnType<typeof useNewTaskFields>

const LATE = "Reading this page took too long. Try again."
const STILL_READ = "The shared page is still being read."

function fillIn(fields: Fields, page: SharedPage): void {
  fields.setShared(page)
  fields.setStartMode(isPlan(page.preview) ? "existing" : "plan")
  if (page.preview.type) fields.setKind(page.preview.type)
  fields.setFileRevision((value) => value + 1)
}

const readFile = async (page: File): Promise<SharedPage> =>
  sharedPage(openSharedApi, await openSharedApi.lookAtFile(page), { file: page })

/** Among a person's own plan files, an HTML file that Share made of a plan is that plan; `onShared` once one is found. */
async function planAmong(
  files: File[],
  onShared: () => void,
): Promise<{ page: File; plan: SharedPage } | null> {
  for (const page of files) {
    if (!/\.html$/i.test(page.name) || !(await page.text()).includes(BUNDLE_TYPE)) continue
    onShared()
    const plan = await readFile(page)
    if (isPlan(plan.preview)) return { page, plan }
  }
  return null
}

/** Waits for `work` unless the returned function is called first. */
function whileWanted<T>(
  work: Promise<T>,
  done: (value: T) => void,
  failed: (problem: string) => void,
): () => void {
  let wanted = true
  work.then(
    (value) => (wanted ? done(value) : undefined),
    (cause: unknown) => (wanted ? failed(shareProblem(cause, LATE)) : undefined),
  )
  return () => {
    wanted = false
  }
}

/** Why a start waits for the shared link in the request, or null: the agent gets the page, never its bare link. */
function linkHold(prompt: string, { reading }: SharedReading): string | null {
  const pasted = sharedIn(prompt)
  if (pasted === null) return null
  if (reading.at === "locked") return "Unlock the shared page, or take its link out."
  if (reading.at !== "failed") return STILL_READ
  return pasted.rest === "" ? "Write what you want beside the link to start anyway." : null
}

/** A shared link in the request becomes the page it names; the other words stay. */
function usePastedPage(fields: Fields, waits: boolean): SharedReading {
  const { prompt } = fields
  const pasted = useReading()
  useLinkField(prompt, pasted, { strict: false, enabled: waits })
  const preview = pasted.reading.at === "read" ? pasted.reading.preview : null
  const words = useRef(prompt)
  useEffect(() => {
    words.current = prompt
  }, [prompt])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page that was read is what is taken
  useEffect(() => {
    if (preview === null || pasted.source === null) return
    return whileWanted(
      sharedPage(openSharedApi, preview, pasted.source),
      (page) => {
        fillIn(fields, page)
        fields.onPrompt(sharedIn(words.current)?.rest ?? "")
      },
      pasted.refuse,
    )
  }, [preview])
  return pasted
}

/** A page picked or dropped: read, then filled in. */
function useReadPage(fields: Fields, onProblem: (problem: string | null) => void) {
  const [reading, setReading] = useState(false)
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])
  const read = (file: File) => {
    stop.current?.()
    setReading(true)
    onProblem(null)
    stop.current = whileWanted(
      readFile(file),
      (page) => {
        setReading(false)
        fillIn(fields, page)
      },
      (problem) => {
        setReading(false)
        onProblem(problem)
      },
    )
  }
  return { reading, read }
}

export type PastedShared = SharedReading & {
  hold: string | null
  /** A page picked here is being read. */
  readingPage: boolean
  readPage: (file: File) => void
}

export function useNewTaskShared(
  fields: Fields,
  { enabled, onProblem }: { enabled: boolean; onProblem: (problem: string | null) => void },
): PastedShared {
  const { files, startMode, shared } = fields
  const waits = enabled && shared === null
  const attached = waits && startMode === "existing"
  const [looking, setLooking] = useState<File[] | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the attached files are what is looked at
  useEffect(() => {
    if (!attached) return
    return whileWanted(
      planAmong(files, () => setLooking(files)),
      (found) => {
        setLooking(null)
        if (found === null) return
        fields.setFiles(files.filter((file) => file !== found.page))
        fillIn(fields, found.plan)
      },
      (problem) => {
        setLooking(null)
        onProblem(problem)
      },
    )
  }, [files, attached])
  const pasted = usePastedPage(fields, waits)
  const picked = useReadPage(fields, onProblem)
  const read = { ...pasted, readPage: picked.read, readingPage: picked.reading }
  if (picked.reading) return { ...read, hold: STILL_READ }
  if (!waits) return { ...read, hold: null }
  const checked = attached && looking === files
  return { ...read, hold: checked ? STILL_READ : linkHold(fields.prompt, pasted) }
}

type SharedModel = Pick<Fields, "shared" | "setShared" | "setStartMode"> & {
  pastedShared: PastedShared
  secondPage: SecondPage
  /** The request: the focus goes there once what had it is gone. */
  fieldId: string
  starting: boolean
  copying: boolean
}

/** What is filled in, above the field; without it the card asks for a request again. */
export function FilledPage({ m }: { m: SharedModel }) {
  if (m.shared === null) return null
  const { preview, file } = m.shared
  const what = isPlan(preview) ? "Remove this plan" : "Remove this page"
  const remove = () => {
    document.getElementById(m.fieldId)?.focus()
    m.setShared(null)
    m.setStartMode("plan")
  }
  return (
    <SharedFacts
      key={preview.ticket}
      preview={preview}
      file={file}
      end={
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={what}
          title={what}
          disabled={m.starting || m.copying}
          onClick={remove}
        >
          <XIcon aria-hidden="true" />
        </Button>
      }
    />
  )
}

/** A page beside the first waits for the person to say what it is. */
function SecondPageAsked({ m }: { m: SharedModel }) {
  const { secondPage: second, fieldId } = m
  const busy = m.starting || m.copying
  if (second.file === null) return null
  const settle = (act: () => void) => () => {
    document.getElementById(fieldId)?.focus()
    act()
  }
  return (
    <div className="os-second" role="alert" data-testid="second-page">
      <span className="os-second-words">
        What is <b>{second.file.name}</b> for?
      </span>
      <Button variant="outline" size="sm" disabled={busy} onClick={settle(second.replace)}>
        <ReplaceIcon aria-hidden="true" />
        {second.only ? "Start from this page" : "Replace the page"}
      </Button>
      <Button variant="outline" size="sm" disabled={busy} onClick={settle(second.attach)}>
        <FilePlusIcon aria-hidden="true" />
        Attach as a reference
      </Button>
    </div>
  )
}

/** The page is a version of something a task here has: that task can take it instead of a new one. */
function BelongsTo({
  page,
  task: { id, title, copy },
  onOpen,
}: {
  page: SharedPage
  task: TaskCopy
  onOpen: (start: OpenSharedStart) => void
}) {
  return (
    <div className="os-second" role="status" data-testid="shared-belongs">
      <span className="os-second-words">
        It belongs to “{title}” in {copy.projectName}.
      </span>
      <Button
        variant="outline"
        size="sm"
        onClick={() => onOpen({ page, purpose: "update", task: id })}
      >
        <HistoryIcon aria-hidden="true" />
        Update that task
      </Button>
    </div>
  )
}

/** Under the request: how reading a shared link goes, a second page, and the task the page belongs to. */
export function SharedNotes({
  m,
  onOpen,
}: {
  m: SharedModel
  /** Left out where the person just came from Open shared and chose a new task there. */
  onOpen: ((start: OpenSharedStart) => void) | undefined
}) {
  const task = m.shared === null ? undefined : takers(m.shared.preview)[0]
  return (
    <>
      {m.pastedShared.reading.at === "read" ? null : <ReadingState shared={m.pastedShared} />}
      <SecondPageAsked m={m} />
      {m.shared && task && onOpen ? (
        <BelongsTo page={m.shared} task={task} onOpen={onOpen} />
      ) : null}
    </>
  )
}
