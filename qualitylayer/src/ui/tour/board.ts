// The tour's own Board: the demo's example ideas and activity on the example's project (jobs,
// acme/platform), the project of the task the tour follows. It lives in the page's memory; nothing is
// started from it, since the example starts no agents.

import { createDemoBoard } from "../demo/board.ts"

/** The example project whose Board the tour opens. */
export const TOUR_BOARD_PROJECT = "platform"

const PROJECTS = [
  { id: "platform", name: "acme/platform" },
  { id: "web", name: "acme/web" },
]

export function createTourBoard(): ReturnType<typeof createDemoBoard> {
  return createDemoBoard({
    projects: () => PROJECTS,
    tasks: () => [],
    location: (project) =>
      project === "platform" || project === "web" ? `/demo/acme/${project}` : undefined,
    start: () => {
      throw new Error("The example starts no agents.")
    },
    example: TOUR_BOARD_PROJECT,
  })
}
