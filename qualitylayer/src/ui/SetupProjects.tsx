// "Your projects" in Setup: the repositories the person's coding agents worked in lately, found in
// their own history on this computer. The ones with a session in the last 14 days start checked;
// "Open with N projects" adds the checked ones through the same add-project route as New task. The
// checked ones are listed together at the top, so none hides behind the footer.

import { FolderPlusIcon } from "lucide-react"
import { useRef, useState } from "react"
import { toast } from "sonner"
import { Input } from "@/components/ui/input"
import type { FoundProject } from "../core/agents/history.ts"
import { AGENT_NAMES } from "../core/agents/ids.ts"
import { offersHostActions } from "./machines/framed.ts"
import { Mark } from "./setup-parts.tsx"
import { ProjectTile } from "./sidebar/ProjectTile.tsx"
import { projectLetters } from "./sidebar/project-model.ts"
import type { FoundProjects } from "./use-found-projects.ts"
import "./first-run.css"

const DAY = 86_400_000

const baseName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path

/** What to tell the person when checked projects could not be added; null when all went in. */
export function notAddedNote(failed: readonly string[]): string | null {
  const names = failed.map(baseName)
  const last = names.pop()
  if (last === undefined) return null
  const list = names.length === 0 ? last : `${names.join(", ")} and ${last}`
  return `Couldn’t add ${list}. Add ${failed.length === 1 ? "it" : "them"} from the sidebar.`
}

/** A path as the person knows it: the home folder is `~` (macOS's /Users/Shared is nobody's home). */
const tilde = (path: string): string =>
  path.replace(/^(\/Users|\/home)\/(?!Shared(?:\/|$))[^/]+(?=\/|$)/, "~")

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`

/** Adds the checked projects. One that cannot be added never holds Setup up; a toast names it. */
export async function addCheckedProjects(found: FoundProjects): Promise<void> {
  const note = notAddedNote((await found.addChosen()).failed)
  if (note !== null) toast.error(note)
}

/** When a project was last worked in, in words. */
export function lastWorked(at: number, now: number): string {
  const days = Math.round((now - at) / DAY)
  if (days < 1) return "today"
  if (days < 14) return `${count(days, "day")} ago`
  return `${count(Math.floor(days / 7), "week")} ago`
}

function ProjectRow({
  project,
  on,
  now,
  onToggle,
}: {
  project: FoundProject
  on: boolean
  now: number
  onToggle: () => void
}) {
  const name = baseName(project.path)
  return (
    <label className="q-onb-proj" data-on={on || undefined}>
      <input
        type="checkbox"
        className="q-onb-proj-check q-fr-proj-check"
        checked={on}
        onChange={onToggle}
        aria-label={name}
      />
      <ProjectTile letters={projectLetters(name)} color="slate" size="row" />
      <b className="q-onb-proj-name" title={name}>
        {name}
      </b>
      <span className="path" title={project.path}>
        {tilde(project.path)}
      </span>
      <span className="meta" title={project.agents.map((agent) => AGENT_NAMES[agent]).join(", ")}>
        {project.sessions === 0
          ? "Added by you"
          : `${count(project.sessions, "conversation")} · ${lastWorked(project.lastAt, now)}`}
      </span>
    </label>
  )
}

/** A folder of the person's own, when the history offered none: the step's one action. */
function AddFirstFolder({ said, onAdd }: { said: string; onAdd: () => void }) {
  return (
    <div className="q-onb-empty">
      <span>{said}</span>
      <button type="button" className="q-btn sm q-onb-add" onClick={onAdd}>
        <FolderPlusIcon className="size-3.5" aria-hidden="true" />
        Add a folder…
      </button>
    </div>
  )
}

/**
 * The found projects with the chosen ones together at the top, so every selection shows above the
 * sticky footer. The order is taken when the list arrives; ticking a box never moves a row.
 */
export function chosenFirst(
  projects: readonly FoundProject[],
  chosen: ReadonlySet<string>,
): FoundProject[] {
  return [...projects].sort((a, b) => Number(chosen.has(b.path)) - Number(chosen.has(a.path)))
}

function useChosenFirst(found: FoundProjects): FoundProject[] {
  const order = useRef<{ from: readonly FoundProject[]; paths: string[] } | null>(null)
  if (order.current?.from !== found.projects)
    order.current = {
      from: found.projects,
      paths: chosenFirst(found.projects, found.chosen).map((p) => p.path),
    }
  const at = new Map(order.current.paths.map((path, index) => [path, index]))
  return [...found.projects].sort(
    (a, b) =>
      (at.get(a.path) ?? Number.MAX_SAFE_INTEGER) - (at.get(b.path) ?? Number.MAX_SAFE_INTEGER),
  )
}

export function ProjectsStep({
  found,
  waiting = false,
}: {
  found: FoundProjects
  /** No active licence yet: the history is read only once there is one; a folder can still be added. */
  waiting?: boolean
}) {
  const [now] = useState(() => Date.now())
  // A machine's page has no folder dialog to show anyone: its folders are typed.
  const typed = !offersHostActions()
  const [typing, setTyping] = useState(false)
  const [path, setPath] = useState("")
  const total = found.projects.length
  const shown = useChosenFirst(found)
  const offer = () => (typed ? setTyping(true) : void found.addFolder())
  // Optional until a project is chosen: only then a check.
  const chosen = found.chosen.size > 0
  const none = found.loaded && (found.failed || total === 0)
  // Before the history is read: the folders the person added themselves, if any.
  const listed = total > 0 && (found.loaded || waiting)
  return (
    <div className="q-onb-st" data-testid="projects-step" aria-busy={!found.loaded && !waiting}>
      <Mark state={chosen ? "ok" : "opt"} />
      <span className="t">Your projects</span>
      <span className="r">{listed ? `${found.chosen.size} of ${total} chosen` : "Optional"}</span>
      <div className="d">
        {!found.loaded && waiting && !listed ? (
          typing ? null : (
            <AddFirstFolder
              said="Projects from your agents’ history show once your licence is active."
              onAdd={offer}
            />
          )
        ) : !found.loaded && !listed ? (
          <p className="q-onb-small" role="status">
            Looking through your agents’ history…
          </p>
        ) : none ? (
          typing ? null : (
            <AddFirstFolder
              said={
                found.failed
                  ? "Your agents’ history couldn’t be read."
                  : "None found in your agents’ history yet."
              }
              onAdd={offer}
            />
          )
        ) : (
          <>
            {found.loaded ? (
              <p className="q-onb-small">
                From your agents’ history. Projects used in the last 14 days start checked.
              </p>
            ) : null}
            <ul className="q-onb-proj-list" aria-label="Projects found">
              {shown.map((project) => (
                <li key={project.path}>
                  <ProjectRow
                    project={project}
                    on={found.chosen.has(project.path)}
                    now={now}
                    onToggle={() => found.toggle(project.path)}
                  />
                </li>
              ))}
            </ul>
          </>
        )}
        {typing ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              void found.addFolder(path).then(() => setPath(""))
            }}
          >
            <Input
              aria-label="Folder path"
              placeholder="Absolute folder path"
              value={path}
              onChange={(event) => setPath(event.target.value)}
            />
            <button type="submit" className="q-btn" disabled={path.trim() === ""}>
              Add folder
            </button>
          </form>
        ) : none || !listed ? null : (
          <button type="button" className="q-link q-onb-add" onClick={offer}>
            Add another folder…
          </button>
        )}
        {found.note !== null ? (
          <p role="status" className="q-onb-small">
            {found.note}
          </p>
        ) : null}
      </div>
    </div>
  )
}
