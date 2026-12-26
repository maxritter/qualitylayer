import type { MemoryStepLesson } from "../../memory-contracts.ts"
import { keptCountOf, type MemoryStageBucket } from "./memory-buckets.ts"

function LessonTitle({
  lesson,
  project,
  onOpenLesson,
}: {
  lesson: MemoryStepLesson
  project: string
  onOpenLesson: (project: string, lesson: string) => void
}) {
  if (lesson.title === null)
    return <span className="text-[color:var(--ql-text-dim)]">This lesson is no longer saved</span>
  return (
    <button
      type="button"
      className="q-link text-left"
      onClick={() => onOpenLesson(project, lesson.id)}
    >
      {lesson.title}
    </button>
  )
}

/** A lesson about the person says so after its title: it applies in every project (App Model: task-memory-record). */
function PersonalTag({ lesson }: { lesson: MemoryStepLesson }) {
  if (!lesson.personal) return null
  return <span className="shrink-0 text-[12.5px] text-[color:var(--ql-text-dim)]">Yours</span>
}

function LessonRow({
  kind,
  lesson,
  project,
  onOpenLesson,
}: {
  kind: "Used" | "Saved"
  lesson: MemoryStepLesson
  project: string
  onOpenLesson: (project: string, lesson: string) => void
}) {
  return (
    <li className="flex items-baseline gap-3 py-1">
      <span className="w-12 shrink-0 text-[color:var(--ql-text-dim)]">{kind}</span>
      <LessonTitle lesson={lesson} project={project} onOpenLesson={onOpenLesson} />
      <PersonalTag lesson={lesson} />
    </li>
  )
}

/** What Verify did to the project's lessons, by name, each with why. */
function KeptLessonRow({
  kind,
  lesson,
  project,
  onOpenLesson,
}: {
  kind: string
  lesson: MemoryStepLesson
  project: string
  onOpenLesson: (project: string, lesson: string) => void
}) {
  return (
    <li className="flex items-baseline gap-3 border-t border-[color:var(--ql-line)] py-2 first:border-t-0">
      <span className="w-[84px] shrink-0 text-[12.5px] text-[color:var(--ql-text-dim)]">
        {kind}
      </span>
      <span className="flex min-w-0 flex-col items-start gap-0.5">
        <span className="flex items-baseline gap-3">
          <LessonTitle lesson={lesson} project={project} onOpenLesson={onOpenLesson} />
          <PersonalTag lesson={lesson} />
        </span>
        {/* A saved lesson carries no why; one also retired shows it on its Retired row. */}
        {kind !== "Saved" && lesson.reason ? (
          <span className="text-[12.5px] leading-[1.45] text-[color:var(--ql-text-dim)]">
            {lesson.reason}
          </span>
        ) : null}
      </span>
    </li>
  )
}

export function StepMemorySection({
  step,
  project,
  onOpenLesson,
}: {
  step: MemoryStageBucket
  project: string
  onOpenLesson: (project: string, lesson: string) => void
}) {
  // Any stage with maintenance activity shows its kept lessons (Verify and custom maintaining stages).
  const keeps = (step.canMaintain || step.id === "verify") && keptCountOf(step) > 0
  return (
    <section className="mt-5" data-stage-memory={step.id}>
      <h3 className="text-[14px] font-semibold">
        {step.label}
        {step.round !== undefined && step.round > 1 ? (
          <span className="ml-2 text-[12px] font-normal text-[color:var(--ql-text-dim)]">
            Round {step.round}
          </span>
        ) : null}
      </h3>
      <ul className="mt-1 list-none p-0">
        {step.used.map((lesson) => (
          <LessonRow
            key={`Used-${lesson.id}`}
            kind="Used"
            lesson={lesson}
            project={project}
            onOpenLesson={onOpenLesson}
          />
        ))}
        {keeps
          ? null
          : step.saved.map((lesson) => (
              <LessonRow
                key={`Saved-${lesson.id}`}
                kind="Saved"
                lesson={lesson}
                project={project}
                onOpenLesson={onOpenLesson}
              />
            ))}
      </ul>
      {keeps ? (
        <div className="mt-3.5" data-testid="kept-at-review">
          <h4 className="text-[14px] font-semibold">Kept at {step.label}</h4>
          <p className="mt-1 mb-1.5 text-[13px] text-[color:var(--ql-text-dim)]">
            At {step.label} the agent checked this task's decisions against the lessons they touch,
            so the project's memory matches what was built.
          </p>
          <ul className="list-none p-0">
            {step.saved.map((lesson) => (
              <KeptLessonRow
                key={`Saved-${lesson.id}`}
                kind="Saved"
                lesson={lesson}
                project={project}
                onOpenLesson={onOpenLesson}
              />
            ))}
            {(step.revised ?? []).map((lesson) => (
              <KeptLessonRow
                key={`Revised-${lesson.id}`}
                kind="Revised"
                lesson={lesson}
                project={project}
                onOpenLesson={onOpenLesson}
              />
            ))}
            {(step.retired ?? []).map((lesson) => (
              <KeptLessonRow
                key={`Retired-${lesson.id}`}
                kind="Retired"
                lesson={lesson}
                project={project}
                onOpenLesson={onOpenLesson}
              />
            ))}
            {(step.confirmed ?? []).map((lesson) => (
              <KeptLessonRow
                key={`Still holds-${lesson.id}`}
                kind="Still holds"
                lesson={lesson}
                project={project}
                onOpenLesson={onOpenLesson}
              />
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
