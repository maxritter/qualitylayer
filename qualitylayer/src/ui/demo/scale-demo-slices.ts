// Slice, walkthrough, and change scaling helpers for `?scale=large` (scale-demo-task.ts).

import type { WalkFile, WalkPoint, WalkSlice, Walkthrough } from "../../core/review/walkthrough.ts"
import type { CommitView, Timeline, TimelineSlice, TimelineTask } from "../../core/timeline.ts"
import type { DocEntry } from "../../server/api.ts"
import type { Api, Changes, TaskDetail } from "../api.ts"
import { LARGE } from "./scale-counts.ts"
import { PER_SLICE, partOf, SLICES } from "./scale-demo-documents.ts"
import { vary } from "./scale-markdown.ts"
import { demoWalkthrough } from "./task/walkthrough.ts"

export const times = <T>(count: number, make: (at: number) => T): T[] =>
  Array.from({ length: count }, (_, at) => make(at))

function buildScaledSlices(base: TimelineSlice[]): TimelineSlice[] {
  let next = 1
  const tickedOf = (j: number): number => {
    const source = base[Math.floor((j * base.length) / SLICES)] as TimelineSlice
    return source.tasks.filter((t) => t.checked).length / Math.max(1, source.tasks.length)
  }
  const first = times(SLICES, (j) => j).find((j) => tickedOf(j) < 1) ?? SLICES
  return times(SLICES, (j): TimelineSlice => {
    const source = base[Math.floor((j * base.length) / SLICES)] as TimelineSlice
    const done =
      j < first
        ? PER_SLICE
        : j === first
          ? Math.min(PER_SLICE - 1, Math.round(tickedOf(j) * PER_SLICE))
          : 0
    const round = partOf(j, base.length)
    return {
      ...structuredClone(source),
      n: j + 1,
      title: round > 0 ? `${source.title} · part ${round + 1}` : source.title,
      commit:
        source.commit === null ? null : `${source.commit.slice(0, 5)}${String(j).padStart(2, "0")}`,
      tasks: times(PER_SLICE, (i): TimelineTask => {
        const from = source.tasks[i % Math.max(1, source.tasks.length)] as TimelineTask
        const id = next++
        const checked = i < done
        return {
          ...structuredClone(from),
          id: `T${id}`,
          title: i >= source.tasks.length ? vary(from.title, i + 1) : from.title,
          checked,
          state: checked ? "done" : "open",
        }
      }),
    }
  })
}

function buildScaledCommits(baseCommits: CommitView[], slices: TimelineSlice[]): CommitView[] {
  return times(SLICES, (j): CommitView => {
    const from = baseCommits[j % Math.max(1, baseCommits.length)]
    const slice = slices[j] as TimelineSlice
    return {
      ...(from === undefined
        ? { sha: "", short: "", subject: "", files: 0, paths: [] }
        : structuredClone(from)),
      sha: `${String(j + 1).padStart(3, "0")}${(from?.sha ?? "c81f2a0cc").slice(3)}`,
      short: `${String(j + 1).padStart(3, "0")}${(from?.short ?? "c81f2a0").slice(3)}`,
      subject: `${slice.title}: ${from?.subject ?? "build the slice"}`.slice(0, 96),
      slice: slice.n,
      tasks: slice.tasks.filter((t) => t.checked).map((t) => t.id),
    }
  }).filter((commit) => commit.tasks.length > 0)
}

function updateLiveProgress(
  task: TaskDetail,
  slices: TimelineSlice[],
  here: TimelineSlice | undefined,
  checked: number,
  total: number,
): void {
  const live = task.live
  if (live?.progress == null || typeof live.progress.total !== "number") return
  const place = here === undefined ? slices.length : here.n
  const index = Math.max(0, here?.tasks.findIndex((t) => !t.checked) ?? 0)
  const card = here?.tasks[index]
  const [activity] = live.progress.activity ?? []
  live.progress = {
    ...live.progress,
    ...(card && activity
      ? { activity: [{ ...activity, slice: place, task: card.id }], activeSlices: [place] }
      : {}),
    slices: SLICES,
    slice: { n: place, at: place },
    task: { id: card?.id ?? "T1", at: index + 1, of: PER_SLICE },
    done: checked,
    total,
    words: { place: `slice ${place} of ${SLICES} · task ${index + 1} of ${PER_SLICE}` },
  }
}

/** The slices of the Plan as the build reads them: 30 slices, 4 tasks each, ticked in the demo's order. */
export function growSlices(task: TaskDetail): void {
  const tl = task.timeline
  if (tl === null || tl.slices.length === 0) return
  const slices = buildScaledSlices(tl.slices)
  const commits = buildScaledCommits(tl.commits, slices)
  const total = slices.reduce((n, s) => n + s.tasks.length, 0)
  const checked = slices.reduce((n, s) => n + s.tasks.filter((t) => t.checked).length, 0)
  const here = slices.find((s) => s.tasks.some((t) => !t.checked))
  task.timeline = {
    ...tl,
    slices,
    columns: slices.map(({ n }) => [{ n, after: null }]),
    commits,
  } satisfies Timeline
  task.slices = slices.map((s) => ({
    n: s.n,
    title: s.title,
    validation: s.validation,
    tasks: s.tasks.map((t) => ({ id: t.id, title: t.title, checked: t.checked })),
    checkpoint: false,
    approved: true,
  }))
  task.progress = { total, checked, slices: SLICES }
  updateLiveProgress(task, slices, here, checked, total)
  if (task.timeline.builder !== null)
    task.timeline.builder = {
      ...task.timeline.builder,
      task: here?.tasks.find((t) => !t.checked)?.id ?? null,
      line: `building slice ${here?.n ?? SLICES} · ${checked} of ${total} tasks`,
    }
  if (task.implementStart !== null)
    task.implementStart = {
      ...task.implementStart,
      slices: SLICES,
      tasks: total,
      flowLine: `Flow: ${SLICES} slices built in this session.`,
    }
}

/** Where each file of the large change began: a clone's diff is its original's. */
export const ORIGIN = new Map<string, string>()

function variantPath(path: string, round: number): string {
  if (round === 0) return path
  const at = path.lastIndexOf("/")
  return at < 0 ? `v${round + 1}-${path}` : `${path.slice(0, at)}/v${round + 1}${path.slice(at)}`
}

/** The walkthrough with 30 slices of 4 files and 25 points. */
export function scaleWalkthrough(walk: Walkthrough): Walkthrough {
  let next = 1
  // Every task of the large world shows this one change, so it is whole even while the demo's own task
  // has built only part of it.
  const base = demoWalkthrough().slices
  const slices = times(SLICES, (j): WalkSlice => {
    const source = base[Math.floor((j * base.length) / SLICES)] as WalkSlice
    const round = partOf(j, base.length)
    const files = times(4, (i): WalkFile => {
      const from = source.files[i % source.files.length] as WalkFile
      const path = variantPath(from.path, round * 3 + Math.floor(i / source.files.length))
      ORIGIN.set(path, from.path)
      return { ...structuredClone(from), path }
    })
    return {
      ...structuredClone(source),
      n: j + 1,
      title: round > 0 ? `${source.title} · part ${round + 1}` : source.title,
      tasks: times(PER_SLICE, (i) => {
        const from = source.tasks[i % Math.max(1, source.tasks.length)] ?? {
          id: "T0",
          title: "A task",
          done: true,
        }
        const id = next++
        return {
          ...from,
          id: `T${id}`,
          title: i >= source.tasks.length ? vary(from.title, i + 1) : from.title,
        }
      }),
      files,
      additions: files.reduce((n, f) => n + (f.additions ?? 0), 0),
      deletions: files.reduce((n, f) => n + (f.deletions ?? 0), 0),
      commits: 1,
    }
  })
  const points = times(LARGE.doneMeans, (at): WalkPoint => {
    const source = walk.points[at % walk.points.length] as WalkPoint
    const own = at < walk.points.length
    return {
      ...structuredClone(source),
      n: at + 1,
      outcome: own ? source.outcome : vary(source.outcome, at + 1),
      ...(own ? {} : { onlyYou: undefined }),
    }
  })
  const files = new Set(slices.flatMap((s) => s.files.map((f) => f.path)))
  return {
    ...walk,
    totals: {
      ...walk.totals,
      files: files.size,
      slices: SLICES,
      tasks: LARGE.planTasks,
      commits: SLICES,
      additions: slices.reduce((n, s) => n + (s.additions ?? 0), 0),
      deletions: slices.reduce((n, s) => n + (s.deletions ?? 0), 0),
    },
    slices,
    points,
  }
}

/** The change of the large task: the files of its walkthrough, 4 to a slice, and a commit for each. */
export function scaleChanges(base: Changes, walk: Walkthrough): Changes {
  const seen = new Set<string>()
  const files = walk.slices
    .flatMap((s) => s.files)
    .filter((f) => !seen.has(f.path) && seen.add(f.path))
    .map((f) => ({
      path: f.path,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
    }))
  return {
    ...base,
    files,
    commits: walk.slices.map((s) => ({
      sha: `demo${String(s.n).padStart(3, "0")}`,
      subject: s.title,
      files: s.files.map((f) => f.path),
    })),
  }
}

/** The big list of the Files tab's drafts: the demo's own, then more of the same kind. */
export async function scaleArtifacts(base: ReturnType<Api["taskArtifacts"]>) {
  const found = await base
  const last = found.task.at(-1)
  if (last === undefined || found.task.length >= 12) return found
  return {
    ...found,
    task: [
      ...found.task,
      ...times(12 - found.task.length, (at) => ({
        ...structuredClone(last),
        name: `${last.name}-${at + 2}`,
        file: last.file.replace(/(\.html)?$/, `-${at + 2}$1`),
        title: `${last.title} · version ${at + 2}`,
        pages: undefined,
      })),
    ],
  }
}

export const LARGE_RECORDS: DocEntry[] = times(
  40,
  (at): DocEntry => ({
    name: `records/${at % 2 === 0 ? "it" : "checks"}-${Math.floor(at / 2) + 1}-run-${at + 1}.txt`,
    label: `Run ${at + 1}`,
    exists: true,
    status: "",
    approved: false,
  }),
)
