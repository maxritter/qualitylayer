import type { ProjectLooks } from "../../core/project-look.ts"
import type { Project, TaskSummary } from "../api.ts"
import { projectBuildGroups } from "../run-attention.ts"
import { historyAt } from "../shell/lines.ts"
import { shellGroups } from "../shell/model.ts"
import { type ActivityWindow, matchesActivity } from "./activity.ts"
import { matchesFactory } from "./factory-filter.ts"
import {
  foldParts,
  knownProjects,
  matchesQuery,
  orderProjects,
  PAST_SHOWN,
  type ProjectGroup,
  type ProjectRef,
  type ProjectView,
  type ProjectViewInput,
  pastLabel,
  projectFacts,
  projectLabel,
  quietNote,
} from "./project-model.ts"
import { bySeat, foldedSignOf, poolForFilter, rowOfTask } from "./project-view-helpers.ts"

function buildProjectGroup(args: {
  project: ProjectRef
  input: ProjectViewInput
  query: string
  searching: boolean
  activity: ActivityWindow
  filtering: boolean
}): ProjectGroup | null {
  const { project, input, query, searching, activity, filtering } = args
  const { tasks, looks, filter, folded, doneOpen, openId, now } = input
  const factory = filter.factory ?? ""
  const mine = tasks.filter((t) => t.project === project.id)
  // The sidebar's own factory key: a task without a factory is Classic, not Standard.
  const sorted = projectBuildGroups(
    shellGroups(
      mine.filter((t) => matchesFactory(t, factory)),
      project.id,
      filter.agent,
      now,
    ),
    input.managed,
  )
  const original =
    filter.agent === "" && factory === ""
      ? sorted
      : projectBuildGroups(shellGroups(mine, project.id, "", now), input.managed)
  const rowOf = (t: TaskSummary) => rowOfTask(t, original, now)
  const openRows = sorted.open.map(rowOf).sort(bySeat)
  const pool = poolForFilter({ need: filter.need, searching, sorted, openRows, rowOf, now })
  const label = projectLabel(project, looks)
  const hits = pool.filter(
    (r) =>
      matchesActivity(r.task, activity, now, input.managed) &&
      (!searching || matchesQuery(`${r.task.title} ${label}`, query)),
  )
  const activeRow = mine.find((t) => t.id === openId)
  if (filtering && hits.length === 0 && activeRow === undefined) return null

  const isFolded = folded.has(project.id) && !searching
  const foldOpen = doneOpen.has(project.id)
  // The open task has a row of its own: the closed fold counts the others.
  const past = (group: readonly TaskSummary[]) => group.filter((t) => foldOpen || t.id !== openId)
  const [shipped, archived] = [past(sorted.shipped), past(sorted.archived)]
  const pastAll = [...shipped, ...archived].sort((a, b) => historyAt(b) - historyAt(a)).map(rowOf)
  const showFold = !filtering && !isFolded && pastAll.length > 0
  const pastShown = showFold && foldOpen ? pastAll.slice(0, PAST_SHOWN) : []
  const rows = isFolded ? [] : [...hits]
  const kept = activeRow === undefined ? undefined : rowOf(activeRow)
  if (
    kept !== undefined &&
    !rows.some((r) => r.task === kept.task) &&
    !pastShown.some((r) => r.task === kept.task)
  )
    rows.push(kept)

  const allOpen = sorted.open.map(rowOf)
  const empty =
    !isFolded && !filtering && allOpen.length === 0 && kept === undefined
      ? mine.length === 0
        ? "No tasks yet"
        : "Nothing open"
      : null
  return {
    ...projectFacts(project, looks),
    folded: isFolded,
    rows,
    pastRows: pastShown,
    pastMore: showFold && foldOpen ? Math.max(0, pastAll.length - PAST_SHOWN) : 0,
    foldLabel: showFold ? pastLabel(shipped.length, archived.length) : null,
    foldParts: showFold ? foldParts({ shipped: shipped.length, archived: archived.length }) : [],
    foldOpen: showFold && foldOpen,
    sign: foldedSignOf(allOpen, input.managed, now),
    empty,
    quiet: allOpen.length === 0,
  }
}

function hiddenProjectIds(
  ordered: ProjectRef[],
  looks: ProjectLooks,
  filterProject: string,
  activeProject: string | undefined,
): Set<string> {
  return new Set(
    ordered
      .filter(
        (p) =>
          looks.projects[p.id]?.hidden === true && filterProject !== p.id && activeProject !== p.id,
      )
      .map((p) => p.id),
  )
}

/** Whether the View menu narrows the list: a need, agent, factory, search or activity is chosen. */
export function viewFiltered(view: {
  need: string
  agent: string
  factory?: string
  query: string
  activity: string
}): boolean {
  const chosen = [view.need, view.agent, view.factory ?? "", view.query.trim()]
  return chosen.some((value) => value !== "") || view.activity !== "any"
}

export function projectView(input: ProjectViewInput): ProjectView {
  const { tasks, looks, filter, openId } = input
  const query = (input.query ?? "").trim()
  const searching = query !== ""
  const activity = input.activity ?? "any"
  const filtering = viewFiltered({ ...filter, query, activity })
  const known = knownProjects(input.projects as Project[], tasks)
  const ordered = orderProjects(known, tasks, looks)
  const active = tasks.find((t) => t.id === openId)
  const hiddenIds = hiddenProjectIds(ordered, looks, filter.project, active?.project)

  const groups: ProjectGroup[] = []
  let quietCount = 0
  for (const project of ordered) {
    if (hiddenIds.has(project.id)) continue
    if (filter.project !== "" && filter.project !== project.id) continue
    const group = buildProjectGroup({ project, input, query, searching, activity, filtering })
    if (group === null) quietCount++
    else groups.push(group)
  }

  return {
    groups,
    hidden: ordered.filter((p) => hiddenIds.has(p.id)).map((p) => projectFacts(p, looks)),
    quietNote: filtering && filter.project === "" ? quietNote(quietCount, filter.need) : null,
    empty: known.length === 0,
  }
}
