// New task from a plan somebody shared: chosen in Open shared, pasted as a link, or attached as the HTML
// file. All three end the same way, with the plan filled in and the words beside it kept.

import { ImportIcon, XIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { SHARED_PLAN_FILE } from "../core/interaction-docs/attachment-rules.ts"
import { BUNDLE_TYPE, linkText, sharedIn } from "../core/share/link.ts"
import type { SharePreview } from "../core/share/types.ts"
import { openSharedApi } from "./api-share.ts"
import type { useNewTaskFields } from "./new-task-fields.ts"
import type { SharedPlan } from "./open-shared/OpenSharedDialog.tsx"
import { ReadingState, SharedFacts } from "./open-shared/SharedParts.tsx"
import { type SharedReading, useLinkField, useReading } from "./open-shared/use-reading.ts"
import { shareProblem } from "./share-words.ts"

type Fields = ReturnType<typeof useNewTaskFields>

const LATE = "Reading this plan took too long. Try again."
const STILL_READ = "The shared page is still being read."
const isPlan = ({ ways }: SharePreview) => ways.includes("plan")

function fillIn(fields: Fields, plan: SharedPlan): void {
  fields.setShared(plan)
  fields.setStartMode("existing")
  if (plan.preview.type) fields.setKind(plan.preview.type)
  fields.setFileRevision((value) => value + 1)
}

/** An attached HTML file that Share made is that plan, not a page to read; `onShared` once one is found. */
async function planAmong(
  files: File[],
  onShared: () => void,
): Promise<{ page: File; plan: SharedPlan } | null> {
  for (const page of files) {
    if (!/\.html$/i.test(page.name) || !(await page.text()).includes(BUNDLE_TYPE)) continue
    onShared()
    const preview = await openSharedApi.lookAtFile(page)
    if (!isPlan(preview)) continue
    const file = new File([page], SHARED_PLAN_FILE, { type: "text/html" })
    return { page, plan: { file, preview } }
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

/** Why a start waits for the shared link in the request, or null: the agent gets the plan, never its bare link. */
function linkHold(prompt: string, { reading }: SharedReading): string | null {
  const pasted = sharedIn(prompt)
  if (pasted === null) return null
  if (reading.at === "locked") return "Unlock the shared page, or take its link out."
  if (reading.at === "failed")
    return pasted.rest === "" ? "Write what you want beside the link to start anyway." : null
  // One that was read and is no plan stays a link; a plan is filled in once its file is there.
  return reading.at === "read" && !isPlan(reading.preview) ? null : STILL_READ
}

/** A link in the request that holds a plan becomes that plan; the other words stay. */
function usePastedPlan(fields: Fields, waits: boolean): SharedReading {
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
    if (preview === null || !isPlan(preview)) return
    return whileWanted(
      openSharedApi.planFile(preview.ticket),
      (file) => {
        fillIn(fields, { file, preview })
        fields.onPrompt(sharedIn(words.current)?.rest ?? "")
      },
      pasted.refuse,
    )
  }, [preview])
  return pasted
}

export function useNewTaskShared(
  fields: Fields,
  { enabled, onProblem }: { enabled: boolean; onProblem: (problem: string | null) => void },
): SharedReading & { hold: string | null } {
  const { files, startMode, shared } = fields
  const existing = startMode === "existing"
  // A plan filled in before counts only while an existing plan is what the task starts from.
  const waits = enabled && (shared === null || !existing)
  const attached = waits && existing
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
  const pasted = usePastedPlan(fields, waits)
  if (!waits) return { ...pasted, hold: null }
  const checked = attached && looking === files
  return { ...pasted, hold: checked ? STILL_READ : linkHold(fields.prompt, pasted) }
}

/** The plan that is filled in, above the field; without it the card asks for a request again. */
export function FilledPlan({
  m,
}: {
  m: Pick<Fields, "shared" | "setShared" | "setStartMode"> & { starting: boolean; copying: boolean }
}) {
  if (m.shared === null) return null
  const remove = () => {
    m.setShared(null)
    m.setStartMode("plan")
  }
  return (
    <SharedFacts
      preview={m.shared.preview}
      end={
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Remove this plan"
          title="Remove this plan"
          disabled={m.starting || m.copying}
          onClick={remove}
        >
          <XIcon aria-hidden="true" />
        </Button>
      }
    />
  )
}

/** A shared link in the request: how reading it goes, and where it belongs when it is no plan. */
export function PastedShared({
  shared,
  onOpen,
}: {
  shared: SharedReading
  onOpen: ((link: string) => void) | undefined
}) {
  const { reading, source } = shared
  if (reading.at === "none") return null
  if (reading.at !== "read") return <ReadingState shared={shared} />
  if (isPlan(reading.preview) || source === null || !("link" in source)) return null
  return (
    <SharedFacts
      preview={reading.preview}
      end={
        onOpen ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpen(linkText(source.link, source.password))}
          >
            <ImportIcon aria-hidden="true" />
            Open shared
          </Button>
        ) : null
      }
    />
  )
}
