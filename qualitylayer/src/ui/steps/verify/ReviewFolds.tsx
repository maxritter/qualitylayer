// Under the review (Workflow model: verify.html): the checks as they ended, one closed fold with the
// board's four stages, every picture the verdicts cite, and one closed Project lessons fold linking
// to Settings › Memory when Verify revised, retired, or confirmed lessons.

import { BrainIcon, ImageIcon } from "lucide-react"
import { type ReactNode, useMemo } from "react"
import type { VerificationRun } from "../../../core/review/screen-evidence.ts"
import type { MemoryStepLesson, MemoryTaskActivityView } from "../../../memory-contracts.ts"
import { useQuery } from "../../hooks.ts"
import { routeHash } from "../../hooks-route-hash.ts"
import { FoldedGroup } from "../../step-page/bands/FoldedGroup.tsx"
import { sectionId } from "../../step-page/sections.ts"
import { IconFold } from "../implement/heads.tsx"
import type { StepPageProps } from "../page-props.ts"
import { factoryFolds } from "./factory-verify.tsx"
import { picturesOf, VerifyPictures } from "./Pictures.tsx"
import { verifyView } from "./progress.ts"
import { anyCheckOf, ChecksFold, type ChecksView } from "./review-parts.tsx"
import { loadVerificationScreens } from "./screens-api.ts"

type VerifyLessonsSummary = {
  revised: MemoryStepLesson[]
  retired: MemoryStepLesson[]
  confirmed: MemoryStepLesson[]
}

function summarizeVerifyLessons(activity: MemoryTaskActivityView | null): VerifyLessonsSummary {
  if (!activity) return { revised: [], retired: [], confirmed: [] }
  const revised: MemoryStepLesson[] = []
  const retired: MemoryStepLesson[] = []
  const confirmed: MemoryStepLesson[] = []
  const seen = {
    revised: new Set<string>(),
    retired: new Set<string>(),
    confirmed: new Set<string>(),
  }
  for (const step of Object.values(activity.steps)) {
    for (const item of step.revised ?? []) {
      if (!seen.revised.has(item.id)) {
        seen.revised.add(item.id)
        revised.push(item)
      }
    }
    for (const item of step.retired ?? []) {
      if (!seen.retired.has(item.id)) {
        seen.retired.add(item.id)
        retired.push(item)
      }
    }
    for (const item of step.confirmed ?? []) {
      if (!seen.confirmed.has(item.id)) {
        seen.confirmed.add(item.id)
        confirmed.push(item)
      }
    }
  }
  for (const attempt of activity.attempts ?? []) {
    for (const item of attempt.kept?.revised ?? []) {
      if (!seen.revised.has(item.id)) {
        seen.revised.add(item.id)
        revised.push({ id: item.id, title: item.id, reason: item.reason })
      }
    }
    for (const item of attempt.kept?.retired ?? []) {
      if (!seen.retired.has(item.id)) {
        seen.retired.add(item.id)
        retired.push({ id: item.id, title: item.id, retired: true, reason: item.reason })
      }
    }
    for (const item of attempt.kept?.confirmed ?? []) {
      if (!seen.confirmed.has(item.id)) {
        seen.confirmed.add(item.id)
        confirmed.push({ id: item.id, title: item.id, reason: item.reason })
      }
    }
  }
  return { revised, retired, confirmed }
}

/** The lessons this change revised, retired or confirmed, each opening in Settings. */
function LessonRows({
  words,
  lessons,
  project,
}: {
  words: string
  lessons: ReturnType<typeof summarizeVerifyLessons>["revised"]
  project: string
}) {
  return lessons.map((lesson) => (
    <li key={lesson.id} className="border-t border-line py-1.5 first:border-t-0">
      <span className="mr-2 text-[12px] text-muted-foreground">{words}</span>
      <a
        className="q-link"
        href={routeHash({
          view: "settings",
          tab: "memory",
          memoryProject: project,
          memoryLesson: lesson.id,
        })}
      >
        {lesson.title ?? lesson.id}
      </a>
      {lesson.reason ? (
        <span className="ml-2 text-[12px] text-muted-foreground">{lesson.reason}</span>
      ) : null}
    </li>
  ))
}

/** The checks as they ended, with where the project's own ran. */
export function useChecks(task: StepPageProps["task"], state: StepPageProps["state"]): ChecksView {
  return useMemo(
    () => ({
      ...verifyView(task, task.verifyLanes ?? [], state.verify?.proof.rows ?? [], Date.now()),
      receipt: task.verifyActivity?.projectChecks,
    }),
    [task, state.verify?.proof.rows],
  )
}

export function ReviewFolds({
  task,
  mode,
  live,
  api,
  checks: view,
  added,
  joined = false,
}: StepPageProps & {
  /** Null where a factory's own page draws them itself. */
  checks: ChecksView | null
  /** What the agent wrote beyond the page's sections, as folds. */
  added: readonly ReactNode[]
  /** The rows join the frame of the page's last folds instead of standing in their own. */
  joined?: boolean
}) {
  const recorded = useQuery(
    (signal) =>
      api === undefined || mode !== "live"
        ? Promise.resolve(null)
        : loadVerificationScreens(api, task.id, signal),
    [api, task.id, mode],
  )
  const memoryActivity = useQuery(
    () =>
      api?.memory?.activity && mode === "live"
        ? api.memory.activity(task.project, task.slug)
        : Promise.resolve(null),
    [api, task.project, task.slug, mode],
  )
  const lessons = useMemo(() => summarizeVerifyLessons(memoryActivity.data), [memoryActivity.data])
  const lessonTotal = lessons.revised.length + lessons.retired.length + lessons.confirmed.length
  const lessonTakeaway = [
    lessons.revised.length > 0 ? `${lessons.revised.length} revised` : "",
    lessons.retired.length > 0 ? `${lessons.retired.length} retired` : "",
    lessons.confirmed.length > 0
      ? `${lessons.confirmed.length} ${lessons.confirmed.length === 1 ? "still holds" : "still hold"}`
      : "",
  ]
    .filter(Boolean)
    .join(", ")

  const runs: readonly VerificationRun[] = recorded.data?.runs ?? []
  const pictures = picturesOf(runs, new Map()).files.length
  const checks = view !== null && anyCheckOf(view) ? view : null
  const stages = factoryFolds(task)
  if (
    stages === null &&
    checks === null &&
    added.length === 0 &&
    pictures === 0 &&
    lessonTotal === 0
  )
    return null
  const settingsMemoryHash = routeHash({
    view: "settings",
    tab: "memory",
    memoryProject: task.project,
  })
  const rows = (
    <>
      {stages}
      {lessonTotal > 0 ? (
        <IconFold
          id={sectionId("Project lessons")}
          title="Project lessons"
          icon={BrainIcon}
          count={lessonTotal}
          takeaway={lessonTakeaway}
        >
          <div className="flex flex-col gap-2 text-[13px]" data-testid="verify-project-lessons">
            <ul className="m-0 list-none p-0">
              <LessonRows words="Revised" lessons={lessons.revised} project={task.project} />
              <LessonRows words="Retired" lessons={lessons.retired} project={task.project} />
              <LessonRows words="Still holds" lessons={lessons.confirmed} project={task.project} />
            </ul>
            <div>
              <a className="q-link text-[12.5px]" href={settingsMemoryHash}>
                Settings › Memory
              </a>
            </div>
          </div>
        </IconFold>
      ) : null}
      {checks !== null ? (
        <ChecksFold title="Checks" view={checks} beside={stages !== null} />
      ) : null}
      {added}
      {pictures > 0 ? (
        <IconFold
          id={sectionId("Pictures")}
          title="Pictures"
          icon={ImageIcon}
          count={pictures}
          takeaway="every capture the reviewers took, latest run first"
        >
          <VerifyPictures runs={runs} loadEvidence={live?.loadEvidence} />
        </IconFold>
      ) : null}
    </>
  )
  return joined ? rows : <FoldedGroup>{rows}</FoldedGroup>
}
