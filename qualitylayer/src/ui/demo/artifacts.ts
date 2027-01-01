// The demo's lasting artifacts: an App Model, a Workflow and a Website kept by one project (the App Model
// is changing in two open tasks), a second project with one lasting artifact and a draft, and a project
// with none. Everything lives in memory: Keep adds an artifact; a reset brings it back.

import type { LibraryMutation } from "../../core/artifact/library-manage.ts"
import type { ProjectLooks } from "../../core/project-look.ts"
import { ApiError, type DraftOnRequest, type KeepRequest, type NewArtifactRequest } from "../api.ts"
import { draftOnArtifact } from "./artifacts-draft-on.ts"
import { createArtifact, keepArtifact, manageArtifact } from "./artifacts-manage.ts"
import {
  commit,
  type DemoArtifactsOptions,
  type DemoArtifactsStore,
  seedDemoArtifacts,
  seedPersonalArtifacts,
} from "./artifacts-seed.ts"
import { buildDraftsOf, buildOverview, findLasting, renderArtifactPage } from "./artifacts-views.ts"
import { DEMO_TASK_ID } from "./identity.ts"

export type { DemoArtifactsOptions }

export function createDemoArtifacts(options: DemoArtifactsOptions) {
  const now = options.now ?? (() => Date.now())
  const opened = now()
  const personalSeed = seedPersonalArtifacts(options.story)
  const store: DemoArtifactsStore = {
    now,
    opened,
    state: seedDemoArtifacts(opened, options.story),
    kept: [],
    personal: [...personalSeed],
    lastAskedShown: false,
    options,
  }

  return {
    overview: (looks: ProjectLooks) => buildOverview(store, looks),
    draftsOf: (task: string) => buildDraftsOf(store, task),
    draftOn: (task: string, project: string, request: DraftOnRequest) =>
      draftOnArtifact(store, task, project, request),
    history: (project: string, name: string) => {
      const artifact = findLasting(store, project, name)
      if (artifact === undefined)
        throw new ApiError(`${name} is not a lasting artifact of this project`, 404, "no_task")
      return { entries: structuredClone(artifact.history), truncated: false }
    },
    keep: (project: string, request: KeepRequest) => keepArtifact(store, project, request),
    manage: (project: string, name: string, request: LibraryMutation) =>
      manageArtifact(store, project, name, request),
    create: (project: string, request: NewArtifactRequest) =>
      createArtifact(store, project, request),
    page: (file: string) => renderArtifactPage(store, file),
    showLastAsked: () => {
      store.lastAskedShown = true
      store.state.lasting
        .find((d) => d.name === "support-admin")
        ?.history.unshift({
          sha: commit(14),
          at: now(),
          subject: "Show when support last asked the bank",
          task: {
            id: DEMO_TASK_ID,
            title: options.markOf(DEMO_TASK_ID)?.title ?? "No double charges",
          },
        })
    },
    reset: () => {
      store.lastAskedShown = false
      store.state = seedDemoArtifacts(now(), options.story)
      store.kept.length = 0
      store.personal.splice(0, store.personal.length, ...personalSeed)
    },
  }
}

export type DemoArtifacts = ReturnType<typeof createDemoArtifacts>
