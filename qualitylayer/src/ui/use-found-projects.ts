// What Setup knows about "Your projects": the repositories found in the agents' history, which of
// them are checked, and adding the checked ones through the add-project route.

import { useCallback, useEffect, useState } from "react"
import type { FoundProject } from "../core/agents/history.ts"
import type { Api } from "./api.ts"

export type ProjectsApi = Partial<
  Pick<Api, "foundProjects" | "chooseProjectFolder" | "pickProjectFolder" | "projectFolder">
>

export type FoundProjects = {
  /** Whether the page can look at all; without it the step is not shown. */
  available: boolean
  /** The list was read (or could not be). */
  loaded: boolean
  failed: boolean
  projects: FoundProject[]
  chosen: ReadonlySet<string>
  note: string | null
  toggle: (path: string) => void
  /** Offer a folder: the one the system's picker names, or the one typed (a machine's page has no picker). */
  addFolder: (typed?: string) => Promise<void>
  /** Register the checked projects; one that cannot be added is skipped and its folder named. */
  addChosen: () => Promise<{ added: number; failed: string[] }>
}

/** The projects with a session in the last 14 days start checked. */
const recentPaths = (found: FoundProject[]): ReadonlySet<string> =>
  new Set(found.filter((project) => project.recent).map((project) => project.path))

/** A folder the person chose themselves, at the top of the list, once. */
function withFolder(held: FoundProject[] | null, path: string): FoundProject[] {
  const list = held ?? []
  return list.some((project) => project.path === path)
    ? list
    : [{ path, sessions: 0, lastAt: Date.now(), agents: [], recent: true }, ...list]
}

function toggled(held: ReadonlySet<string>, path: string): ReadonlySet<string> {
  const next = new Set(held)
  if (!next.delete(path)) next.add(path)
  return next
}

type Picked = { path: string } | { note: string }

/** The repository a folder (picked, or typed and looked at) holds, or the reason there is none. */
const repositoryOf = (checkout: string | null): Picked =>
  checkout === null ? { note: "That folder has no Git repository." } : { path: checkout }

/** The repository a folder picker chose, or the reason there is none (null: nothing was chosen). */
async function pickedRepository(pick: ProjectsApi["pickProjectFolder"]): Promise<Picked | null> {
  try {
    const picked = await pick?.()
    return picked?.kind !== "selected" ? null : repositoryOf(picked.folder.checkout)
  } catch (cause) {
    return { note: cause instanceof Error ? cause.message : "The folder could not be chosen." }
  }
}

/** The repository a typed folder holds, or the reason there is none (null: nothing to look at it with). */
async function typedRepository(
  look: ProjectsApi["projectFolder"],
  path: string,
): Promise<Picked | null> {
  try {
    return look === undefined ? null : repositoryOf((await look(path.trim())).checkout)
  } catch (cause) {
    return { note: cause instanceof Error ? cause.message : "The folder could not be opened." }
  }
}

/** The history, read once the licence is active. */
function useHistory(read: ProjectsApi["foundProjects"], ready: boolean) {
  const [projects, setProjects] = useState<FoundProject[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (read === undefined || !ready || projects !== null || failed) return
    let current = true
    read().then(
      (found) => {
        if (!current) return
        // A folder the person added before the history was read (no licence yet) stays, and stays chosen.
        setProjects((held) => [
          ...(held ?? []).filter((own) => !found.some((one) => one.path === own.path)),
          ...found,
        ])
        setChosen((held) => new Set([...held, ...recentPaths(found)]))
      },
      () => current && setFailed(true),
    )
    return () => {
      current = false
    }
  }, [read, ready, projects, failed])
  return { projects, setProjects, failed, chosen, setChosen }
}

/** Read once the licence is active, checked as the plan says. */
export function useFoundProjects(api: ProjectsApi, ready: boolean): FoundProjects {
  const { projects, setProjects, failed, chosen, setChosen } = useHistory(api.foundProjects, ready)
  const [note, setNote] = useState<string | null>(null)
  const toggle = useCallback(
    (path: string) => setChosen((held) => toggled(held, path)),
    [setChosen],
  )
  const addFolder = async (typed?: string) => {
    setNote(null)
    const picked =
      typed === undefined
        ? await pickedRepository(api.pickProjectFolder)
        : await typedRepository(api.projectFolder, typed)
    if (picked === null) return
    if ("note" in picked) return setNote(picked.note)
    setProjects((held) => withFolder(held, picked.path))
    setChosen((held) => new Set(held).add(picked.path))
  }
  const addChosen = async () => {
    const failed: string[] = []
    for (const path of chosen)
      if (
        !(await api.chooseProjectFolder?.(path).then(
          () => true,
          () => false,
        ))
      )
        failed.push(path)
    return { added: chosen.size - failed.length, failed }
  }
  return {
    available: api.foundProjects !== undefined,
    loaded: projects !== null || failed,
    failed,
    projects: projects ?? [],
    chosen,
    note,
    toggle,
    addFolder,
    addChosen,
  }
}
