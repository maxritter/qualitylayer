// New task's artifact picker asks the server directly: which pages a project has, and the one that was picked as a
// file to plan from (`NewTaskArtifact.tsx`). The demo answers both from the library its other pages show.

import type { Api } from "../api.ts"

export type DemoPages = Pick<Api, "artifactsOverview" | "artifactPage"> & {
  /** The planner was told of a change on this task's Plan page. */
  planEdited?: (task: string) => void
}

const PICKED = /^\/api\/(task|project)s\/([^/]+)\/artifacts\/([^/]+)\/original-plan$/

/** The body of the answer, or null for a request that asks for no artifact. */
export async function demoArtifactAnswer(
  pages: DemoPages | undefined,
  pathname: string,
): Promise<object | null> {
  if (pages === undefined) return null
  if (pathname === "/api/artifacts") return pages.artifactsOverview()
  const [, scope, id, file] = PICKED.exec(pathname) ?? []
  if (scope === undefined || id === undefined || file === undefined) return null
  const where = { scope: scope as "task" | "project", id: decodeURIComponent(id) }
  return { html: await pages.artifactPage(where, decodeURIComponent(file)) }
}
