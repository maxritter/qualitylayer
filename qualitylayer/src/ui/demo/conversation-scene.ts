// Which session a window of the demo shows: the part of the story its task is at, or what the address asks for.

import type { RunWindow } from "../run-context.tsx"
import { runTaskId } from "../runs-api.ts"
import { storyScene } from "./gallery-conversation.ts"
import { placeOf, tellsBug } from "./story-place.ts"

/** Short turns a long session can hold: the most any page of the demonstration draws. */
const MOST_TURNS = 5000

/** What the page's address asks the demonstration to show instead of the usual session. */
export type DemoScene = { gallery?: string; turns?: number; said?: string }

/**
 * `?gallery=<name>` picks a gallery session, `?turns=<n>` a session of that many short turns.
 * The demo story (`?story`, story-world.ts) with a moment (`?moment=`) shows the payments
 * task's own session at that step; without it the moment keeps the general session its checks exercise.
 */
export function demoScene(search: string): DemoScene {
  const params = new URLSearchParams(search)
  const turns = Number(params.get("turns"))
  const moment = params.get("moment")
  const gallery =
    params.get("gallery") ?? (moment && params.has("story") ? storyScene(moment) : undefined)
  return {
    ...(gallery ? { gallery } : {}),
    ...(Number.isInteger(turns) && turns > 0 ? { turns: Math.min(turns, MOST_TURNS) } : {}),
  }
}

/**
 * What a window's session shows: the part of the story its task is at, once a click has moved it there, in the tour
 * and for the bug, with the person's own words where they sent some; else what the address asks for.
 */
export function sceneOf(run: RunWindow, search: string): DemoScene {
  const task = runTaskId(run) ?? ""
  const place = placeOf(task)
  const told = place?.moved || tellsBug(task) || new URLSearchParams(search).has("tour")
  const gallery = place && told ? storyScene(place.at) : undefined
  if (gallery === undefined) return demoScene(search)
  return { gallery, ...(place?.said ? { said: place.said } : {}) }
}
