import type { Api } from "../api.ts"
import { DEMO_TASK_ID } from "../demo/identity.ts"

const CONNECTED_TASKS = new Set([DEMO_TASK_ID, "product-brief"])

/**
 * The tour keeps its workflow tasks and the existing artifact example; the ordinary demo keeps its catalog.
 */
export function connectedTourCatalog(source: Api): Api {
  return {
    ...source,
    tasks: async () => (await source.tasks()).filter((task) => CONNECTED_TASKS.has(task.id)),
    projects: async () =>
      (await source.projects()).filter(
        (project) => project.id === "platform" || project.id === "web",
      ),
    homeFacts: (request) =>
      source.homeFacts({ ...request, project: request.project || "platform" }),
  }
}

/** The example's person: the illustrative world names Sam Rivera, never the viewer. */
export function tourExampleApi(source: Api): Api {
  return {
    ...source,
    identity: async () => ({ version: (await source.identity()).version, name: "Sam Rivera" }),
  }
}
