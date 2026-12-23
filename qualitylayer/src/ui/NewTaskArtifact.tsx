import { FileCodeIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { ProjectArtifacts } from "../core/artifact/format.ts"
import { artifactApi } from "./api-artifacts.ts"
import { call } from "./http.ts"

type Choice = { label: string; file: string; name: string; task?: string }
function add(
  choices: Choice[],
  item: { name: string; title: string; file?: string; pages?: { page: string; file: string }[] },
  task?: string,
) {
  const pages = item.pages?.length ? item.pages : item.file ? [{ page: "", file: item.file }] : []
  for (const page of pages) {
    const suffix = pages.length > 1 ? ` · ${page.page}` : ""
    choices.push({
      label: (item.title || item.name) + suffix,
      file: page.file,
      task,
      name: pages.length > 1 ? `${item.name}-${page.page}` : `${item.name}.html`,
    })
  }
}

export function planChoices(project: ProjectArtifacts) {
  const choices: Choice[] = []
  for (const item of project.personal) add(choices, item)
  for (const item of project.lasting)
    if (!("broken" in item) && !item.archivedAt && !item.deletedAt) add(choices, item)
  for (const item of project.drafts) add(choices, item, item.task.id)
  return choices
}

function usePlanChoices(project?: string) {
  const [choices, setChoices] = useState<Choice[]>([])
  const [status, setStatus] = useState("")
  async function list() {
    if (!project) {
      setStatus("Choose a project first.")
      return
    }
    setStatus("Reading artifacts…")
    try {
      const found = (await artifactApi.artifactsOverview(false)).projects.find(
        (p) => p.id === project,
      )
      const items = found ? planChoices(found) : []
      setChoices(items)
      setStatus(items.length ? "" : "No artifacts in this project. Attach a file instead.")
    } catch {
      setStatus("Could not read artifacts. Reopen to try again.")
    }
  }
  return { choices, status, list }
}

async function loadChoice(choice: Choice, project: string | undefined, signal: AbortSignal) {
  const scope = choice.task ? "tasks" : "projects"
  const id = choice.task ?? project ?? ""
  const { html } = await call<{ html: string }>(
    `/api/${scope}/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(choice.file)}/original-plan`,
    { signal },
  )
  return new File([html], choice.name, { type: "text/html" })
}

export function NewTaskArtifact({
  project,
  disabled,
  onPick,
  onError,
}: {
  project?: string
  disabled: boolean
  onPick: (file: File) => void
  onError: (message: string | null) => void
}) {
  const { choices, status, list } = usePlanChoices(project)
  const [busy, setBusy] = useState(false)
  const current = useRef<AbortController | null>(null)
  useEffect(() => () => current.current?.abort(), [])
  async function pick(choice: Choice) {
    const controller = new AbortController()
    current.current = controller
    setBusy(true)
    onError(null)
    try {
      const file = await loadChoice(choice, project, controller.signal)
      if (!controller.signal.aborted) onPick(file)
    } catch (error) {
      if (!controller.signal.aborted)
        onError(error instanceof Error ? error.message : "Choose another page or attach a file.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) void list()
      }}
    >
      <DropdownMenuTrigger disabled={disabled || busy} className="q-btn sm">
        <FileCodeIcon size={14} aria-hidden="true" />
        {busy ? "Reading page…" : "Choose artifact"}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {status ? (
          <DropdownMenuItem disabled>{status}</DropdownMenuItem>
        ) : (
          choices.map((choice) => (
            <DropdownMenuItem
              key={JSON.stringify([choice.task, choice.file])}
              onClick={() => pick(choice)}
            >
              {choice.label}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
