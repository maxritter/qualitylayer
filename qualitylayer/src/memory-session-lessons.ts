// The lessons one session block carries: the pinned ones, and those its first message matches or,
// after a compaction, the ones it was sent before.

import type { MemoryService } from "./core/memory/index.ts"
import { composeHits } from "./core/memory/ranking.ts"
import { ANSWER_TAG, type MemoryPreview, PERSONAL_PROJECT } from "./memory-contracts.ts"
import { MATCHED_MAX, PINNED_MAX, type SessionEntry } from "./memory-session-store.ts"

export type BlockReason = "first" | "compact"
/** Which lessons the bound task's stage may read; without a policy, both. */
export type LessonAccess = { project: boolean; personal: boolean }
export type LessonStore = { service: MemoryService; project: string; access: LessonAccess }

const MESSAGE_MAX_CHARS = 2000

export async function loadPinnedLessons({
  service,
  project,
  access,
}: LessonStore): Promise<MemoryPreview[]> {
  // This repository's pinned lessons, then the person's, five in all.
  const pinnedOf = async () =>
    [
      ...(access.project ? await service.pinned(project) : []),
      ...(access.personal ? await service.pinned(PERSONAL_PROJECT) : []),
    ].slice(0, PINNED_MAX)
  const pinned = await pinnedOf()
  // A pinned lesson whose files changed long ago retires when its states are read: read them first.
  if (pinned.length === 0) return pinned
  if (access.project) await service.sources(project).catch(() => null)
  return pinnedOf()
}

type Eligible = (lesson: Pick<MemoryPreview, "id" | "sources" | "tags">) => boolean

/** After a compaction, the lessons this session was matched before, as they read now. */
async function rereadMatched(
  { service, project, access }: LessonStore,
  ids: readonly string[],
  eligible: Eligible,
): Promise<MemoryPreview[]> {
  const matched: MemoryPreview[] = []
  for (const id of ids) {
    try {
      const { content, ...rest } = await service.read(id)
      const inScope =
        (access.project && rest.project === project) ||
        (access.personal && rest.project === PERSONAL_PROJECT)
      if (inScope && rest.state === "active" && eligible(rest))
        matched.push({ ...rest, preview: content.slice(0, 240) })
    } catch {
      // A lesson that is gone is simply not sent again.
    }
  }
  return matched
}

export async function loadMatchedLessons(
  store: LessonStore,
  input: { message?: string; reason: BlockReason },
  known: SessionEntry | undefined,
  pins: ReadonlySet<string>,
): Promise<MemoryPreview[]> {
  const { service, project, access } = store
  // Task answers stay out of automatic matches. Changed files do not invalidate a lesson: include
  // it with its sources-changed mark so the agent can check whether the reason still holds.
  const eligible: Eligible = (lesson) => !pins.has(lesson.id) && !lesson.tags.includes(ANSWER_TAG)
  if (input.reason === "compact") return rereadMatched(store, known?.matched ?? [], eligible)
  const trimmed = (input.message ?? "").trim()
  if (!trimmed) return []
  const projects = [
    ...(access.project ? [project] : []),
    ...(access.personal ? [PERSONAL_PROJECT] : []),
  ]
  const found = await service.searchProjects(
    projects,
    (input.message as string).slice(0, MESSAGE_MAX_CHARS),
    PINNED_MAX + MATCHED_MAX,
  )
  const projectHits = access.project ? (found.lessons[0] ?? []).filter(eligible) : []
  const personalHits = access.personal
    ? (found.lessons[access.project ? 1 : 0] ?? []).filter(eligible)
    : []
  return composeHits(projectHits, personalHits, MATCHED_MAX, found.exact)
}
