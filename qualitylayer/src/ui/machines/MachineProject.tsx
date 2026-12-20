// The project a guided Setup starts its first task in: a folder path, checked once the person pauses
// or leaves the field, with the repositories found in the agents' history and Choose… beside it.

import { CircleAlertIcon, FolderGit2Icon, LoaderCircleIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Mark } from "../setup-parts.tsx"
import type { FoundProjects, ProjectsApi } from "../use-found-projects.ts"
import { offersHostActions } from "./framed.ts"

type FolderApi = Pick<ProjectsApi, "projectFolder" | "pickProjectFolder">
type Check =
  | { kind: "idle" }
  | { kind: "checking"; path: string }
  | { kind: "ok"; path: string; checkout: string }
  | { kind: "bad"; path: string; line: string }

/** A pause this long after typing checks the path; leaving the field or Enter checks at once. */
const PAUSE_MS = 600
const shortPath = (path: string) => path.replace(/^(\/Users|\/home)\/[^/]+(?=\/|$)/, "~")

/** The path without trailing separators, in one pass (no backtracking regex). */
function withoutTrailingSlashes(path: string): string {
  let end = path.length
  while (end > 0 && (path[end - 1] === "/" || path[end - 1] === "\\")) end--
  return path.slice(0, end)
}

/** `~/code/api` as the absolute path the server takes, once the home folder is known. */
const expandHome = (typed: string, home: string | null): string =>
  home !== null && (typed === "~" || typed.startsWith("~/"))
    ? `${withoutTrailingSlashes(home)}${typed.slice(1)}`
    : typed

function useFolderCheck(
  api: FolderApi,
  machine: string | null,
  onChange: (checkout: string) => void,
) {
  const [check, setCheck] = useState<Check>({ kind: "idle" })
  const home = useRef<string | null>(null)
  const sequence = useRef(0)
  const missing =
    machine === null ? "No folder at this path." : `No folder at this path on ${machine}.`
  const run = async (typed: string, quiet: boolean) => {
    const path = typed.trim()
    const mine = ++sequence.current
    if (!path || api.projectFolder === undefined) return setCheck({ kind: "idle" })
    setCheck({ kind: "checking", path })
    let next: Check
    try {
      if (path.startsWith("~") && home.current === null)
        home.current = (await api.projectFolder()).path
      const folder = await api.projectFolder(expandHome(path, home.current))
      next = folder.checkout
        ? { kind: "ok", path, checkout: folder.checkout }
        : { kind: "bad", path, line: "This folder isn’t a Git repository." }
    } catch {
      next = { kind: "bad", path, line: missing }
    }
    if (mine !== sequence.current) return
    // A pause never shows an error mid-typing; leaving the field or Enter does.
    setCheck(next.kind === "bad" && quiet ? { kind: "idle" } : next)
    if (next.kind === "ok") onChange(next.checkout)
  }
  const cancel = () => {
    sequence.current++
    setCheck({ kind: "idle" })
  }
  return { check, run, cancel, setCheck }
}

export function MachineProject({
  found,
  value,
  onChange,
  machine,
  api = {},
}: {
  found: FoundProjects
  /** The checked repository Start a task uses; empty until a path is checked. */
  value: string
  onChange: (checkout: string) => void
  /** The other computer's name; null on this computer. */
  machine: string | null
  api?: FolderApi
}) {
  const [text, setText] = useState(value)
  const { check, run, cancel, setCheck } = useFolderCheck(api, machine, onChange)
  const pause = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (pause.current) clearTimeout(pause.current)
    },
    [],
  )
  const canPick = offersHostActions() && api.pickProjectFolder !== undefined
  const ok = check.kind === "ok" && check.path === text.trim() && value !== ""
  const type = (next: string) => {
    setText(next)
    cancel()
    // The footer changes only on a checked path: leaving a checked one clears it once.
    if (value !== "") onChange("")
    if (pause.current) clearTimeout(pause.current)
    pause.current = setTimeout(() => void run(next, true), PAUSE_MS)
  }
  const now = (next: string) => {
    if (pause.current) clearTimeout(pause.current)
    setText(next)
    if (next.trim() === "") return cancel()
    // Leaving a path already checked changes nothing.
    if (check.kind === "ok" && check.path === next.trim() && value !== "") return
    if (value !== "") onChange("")
    void run(next, false)
  }
  const choose = async () => {
    try {
      const picked = await api.pickProjectFolder?.()
      if (picked?.kind !== "selected") return
      // The chosen folder wins over a typed path still being checked.
      if (pause.current) clearTimeout(pause.current)
      cancel()
      const path = picked.folder.path
      setText(path)
      if (picked.folder.checkout) {
        setCheck({ kind: "ok", path, checkout: picked.folder.checkout })
        onChange(picked.folder.checkout)
      } else {
        setCheck({ kind: "bad", path, line: "This folder isn’t a Git repository." })
        if (value !== "") onChange("")
      }
    } catch {
      setCheck({ kind: "bad", path: text, line: "The folder couldn’t be chosen. Type its path." })
    }
  }
  const bad = check.kind === "bad" && check.path === text.trim() ? check : null
  const where = machine === null ? "this computer" : machine
  return (
    <div className="q-onb-st" data-testid="machine-project">
      <Mark state={ok ? "ok" : "you"} />
      <span className="t">Project</span>
      <span className="r" />
      <div className="d">
        <div className="q-machine-path" data-invalid={bad ? true : undefined}>
          <FolderGit2Icon className="size-3.5" aria-hidden="true" />
          <input
            aria-label={`Project folder on ${where}`}
            aria-invalid={bad ? true : undefined}
            aria-describedby={bad ? "machine-project-error" : undefined}
            placeholder="~/code/your-repository"
            value={text}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => type(event.target.value)}
            onBlur={(event) => now(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") now(event.currentTarget.value)
            }}
          />
          {check.kind === "checking" ? (
            <LoaderCircleIcon className="size-3.5 q-machine-spin" aria-label="Checking" />
          ) : null}
          {canPick ? (
            <button type="button" className="q-btn sm quiet" onClick={() => void choose()}>
              Choose…
            </button>
          ) : null}
        </div>
        {bad ? (
          <p className="q-machine-error" id="machine-project-error" role="alert">
            <CircleAlertIcon className="size-3.5" aria-hidden="true" />
            {bad.line}
          </p>
        ) : null}
        {found.projects.length ? (
          <div className="q-machine-repositories">
            {found.projects.slice(0, 6).map((project) => (
              <button
                key={project.path}
                type="button"
                className="q-machine-chip"
                aria-pressed={text.trim() === project.path}
                title={project.path}
                onClick={() => now(project.path)}
              >
                <FolderGit2Icon className="size-3" aria-hidden="true" />
                <span>{shortPath(project.path)}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}
