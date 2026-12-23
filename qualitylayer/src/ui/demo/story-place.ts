// Which story each task of the demo tells and where in it the task is now. The address opens a task at one moment;
// an answer, a decision or a finished stage moves it on (`story-path.ts`). Its session and its terminal read here
// which part of the story they show, so they never speak of a stage the task has left.

import type { TaskDetail } from "../api.ts"
import { DEMO_TASK_ID } from "./identity.ts"
import { BUG_TASK } from "./items.ts"

export type Story = "billing" | "bug" | "review"

export type Place = {
  /** A moment of the billing task, a state of the bug, or `review`. */
  at: string
  /** The task came here from a click, not from the address. */
  moved?: true
  /** The agent the visitor started it with. */
  agent?: NonNullable<TaskDetail["session"]>["agent"]
  /** The person's own words that brought it here. */
  said?: string
}

const OWN: [string, Story][] = [
  [DEMO_TASK_ID, "billing"],
  [BUG_TASK, "bug"],
]
const stories = new Map(OWN)
const places = new Map<string, Place>()

export const storyOfTask = (id: string): Story | undefined => stories.get(id)
/** The usage-billing story: the demo's own task, or one the visitor started. */
export const tellsBilling = (id: string): boolean => stories.get(id) === "billing"
export const tellsBug = (id: string): boolean => stories.get(id) === "bug"

/** A task the visitor started tells this story from now on. */
export const tellStory = (id: string, story: Story): void => {
  stories.set(id, story)
}

export const placeOf = (id: string | undefined): Place | undefined =>
  id === undefined ? undefined : places.get(id)
export const setPlace = (id: string, place: Place): void => {
  places.set(id, place)
}

/** The demo as it opens: only its own tasks, none of them moved. */
export function forgetPlaces(): void {
  stories.clear()
  for (const [id, story] of OWN) stories.set(id, story)
  places.clear()
}
