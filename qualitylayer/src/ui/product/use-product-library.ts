import { useState } from "react"
import type { MakekitPreview } from "../../core/product/library-types.ts"
import type { Project } from "../api.ts"
import type { ProductDesignClient } from "../api-product.ts"
import type { Route } from "../hooks-route.ts"
import { changeActions, folderActions, projectActions } from "./library-actions.ts"
import type { ChangeReview, Intent, Target } from "./ProductLibraryDialogs.tsx"
import { loadStatus, useLibraryItems, useLibraryRun } from "./use-library-state.ts"

export type IdeaIntent = Extract<Intent, { kind: "idea" }>

export type LibraryDialog =
  | { kind: "folder"; target?: Target }
  | { kind: "picker"; intent: Intent }
  | { kind: "name"; target: Target }
  | { kind: "idea"; project: Project; intent: IdeaIntent }
  | { kind: "manage"; target: Target }
  | { kind: "review"; review: ChangeReview }
  | { kind: "updates"; target: Target; source?: string }
  | { kind: "history"; project?: Project }

type Notice = { text: string; label?: string; action?: () => void }

export type LibraryProps = {
  projects: Project[]
  client: ProductDesignClient
  go: (route: Route) => void
  active?: string
  makekitAvailable: boolean
}

export type Library = ReturnType<typeof useProductLibrary>

/** What the actions work with: the page's state, and how it shows, opens and runs things. */
export type LibraryBase = LibraryProps & {
  items: ReturnType<typeof useLibraryItems>
  run: (action: () => Promise<void>) => void
  show: (next?: LibraryDialog) => void
  open: (project: Project, reset?: boolean) => void
  changed: () => void
  readTarget: (project: Project) => Promise<Target>
  setSource: (source?: MakekitPreview) => void
  setNotice: (notice?: Notice) => void
  setQuery: (query: string) => void
}

export function useProductLibrary(props: LibraryProps) {
  const { client, go, active } = props
  const [source, setSource] = useState<MakekitPreview>()
  const [dialog, setDialog] = useState<LibraryDialog>()
  const [version, setVersion] = useState(0)
  const [notice, setNotice] = useState<Notice>()
  const [query, setQuery] = useState("")
  const items = useLibraryItems(props)
  const { busy, error, setError, hold, run } = useLibraryRun(() => {
    setDialog(undefined)
    setSource(undefined)
    items.refresh()
  })

  function show(next?: LibraryDialog) {
    setError("")
    setDialog(next)
  }

  function changed() {
    show()
    items.refresh()
    setVersion((n) => n + 1)
  }

  function open(project: Project, reset = true) {
    setSource(undefined)
    if (reset) setNotice(undefined)
    go({ view: "product", project: project.id })
  }

  function back() {
    show()
    setSource(undefined)
    setNotice(undefined)
    if (active) go({ view: "product" })
  }

  async function readTarget(project: Project) {
    return { project, status: await loadStatus(client, project.id) }
  }

  const saved = items.targets
    .flatMap(({ project, status }) => status.copies.map((copy) => ({ project, copy })))
    .sort((a, b) => b.copy.at.localeCompare(a.copy.at))

  const base = {
    ...{ ...props, items, saved, source, dialog, version, notice, query, setQuery, busy, error },
    ...{ show, hold, run, open, back, changed, readTarget, setSource, setNotice },
  }
  return { ...base, ...folderActions(base), ...projectActions(base), ...changeActions(base) }
}
