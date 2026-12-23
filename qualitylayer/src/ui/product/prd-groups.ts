import type { DesignFlow } from "../../core/design/schema.ts"
import type { PrdEpic, PrdStory } from "../../core/product/schema.ts"
import { matchesProductSearch } from "./ProductLibraryParts.tsx"
import type { EpicGroup } from "./ProductPrdParts.tsx"

/** The epic's stories in its own order, then those that only name the epic; each story once. */
function takeEpicStories(epic: PrdEpic, stories: readonly PrdStory[], seen: Set<string>) {
  const listed = epic.storyIds.map((id) => stories.findLast((story) => story.id === id))
  const naming = stories.filter((story) => story.epicId === epic.id)
  const taken: PrdStory[] = []
  for (const story of [...listed, ...naming]) {
    if (!story || seen.has(story.id)) continue
    seen.add(story.id)
    taken.push(story)
  }
  return taken
}

export function groupStoriesByEpic(
  epics: readonly PrdEpic[],
  stories: readonly PrdStory[],
): EpicGroup[] {
  const seen = new Set<string>()
  const groups: EpicGroup[] = epics.map((epic) => ({
    id: epic.id,
    name: epic.name,
    initiativeId: epic.initiativeId,
    stories: takeEpicStories(epic, stories, seen),
  }))
  const other = stories.filter((story) => !seen.has(story.id))
  return [...groups, { id: "__other", name: "Other stories", stories: other }].filter(
    (group) => group.stories.length > 0,
  )
}

export type StoryNames = {
  screenNames?: Record<string, string>
  flows?: Record<string, DesignFlow>
}

/** Every text a search finds a story by. */
function storyTexts(story: PrdStory, { screenNames, flows }: StoryNames) {
  const flow = story.flowId ? flows?.[story.flowId] : undefined
  return [
    story.id,
    story.title,
    story.summary,
    story.userStory ?? "",
    ...story.screenIds.map((id) => screenNames?.[id] ?? ""),
    ...(flow?.steps.map((step) => step.label ?? "") ?? []),
    ...story.acceptanceCriteria,
  ]
}

/** The epics a search leaves: whole when the epic matches, else with its matching stories. */
export function matchingGroups(groups: EpicGroup[], query: string, names: StoryNames) {
  if (!query) return groups
  return groups.flatMap((group) => {
    if (matchesProductSearch(query, group.name, group.id)) return [group]
    const stories = group.stories.filter((story) =>
      matchesProductSearch(query, ...storyTexts(story, names)),
    )
    return stories.length ? [{ ...group, stories }] : []
  })
}

/** Whether a link to `id` means this story, which may have carried another ID before. */
export const isStory = (story: PrdStory, id: string | undefined) =>
  story.id === id || (id !== undefined && !!story.aliases?.includes(id))
