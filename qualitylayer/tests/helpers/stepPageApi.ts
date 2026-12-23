// The App's API for a task with step pages: the demo's in-memory world for everything else, the
// fixture task at one step, and a record of every call the step page makes.

import type { FlowStepId } from "../../src/core/flow.ts"
import type { Api, TaskDetail } from "../../src/ui/api.ts"
import { createDemoApi } from "../../src/ui/demo/api.ts"
import { refusedExportSvg } from "../../src/ui/demo/pictures.ts"
import { stepTask } from "./stepPageFixture.ts"

export type Call = { name: string; args: unknown[] }

const ARTIFACT = `<!doctype html><html><head><title>The editor</title></head><body style="font:14px system-ui;margin:0;padding:24px;background:#f6f5f1"><h1 style="font-size:18px;margin:0 0 8px">Edit published agent</h1><p style="margin:0">Saving a copy · the live agent keeps answering.</p></body></html>`

export function stepPageApi(step: FlowStepId, patch: (task: TaskDetail) => TaskDetail = (t) => t) {
  const demo = createDemoApi()
  let task = patch(stepTask(step))
  const calls: Call[] = []
  const note = (name: string, ...args: unknown[]) => calls.push({ name, args })
  const api: Api = {
    ...demo.api,
    tasks: async () => [task, ...(await demo.api.tasks())],
    task: async (id) => (id === task.id ? task : demo.api.task(id)),
    taskArtifacts: async (id) =>
      id !== task.id
        ? demo.api.taskArtifacts(id)
        : {
            task: [
              {
                file: "artifacts/builder-editor.html",
                name: "builder-editor",
                scope: "task",
                title: "The editor",
                purpose: "Editing a published agent",
                changed: null,
                updated: Date.now(),
                sections: [],
                width: 1280,
                thumb: null,
                comments: 0,
              },
            ],
            project: [],
            projectId: "proj",
            projectName: "fixture",
          },
    artifactPage: async (where, file) => {
      if (where.id !== task.id) return demo.api.artifactPage(where, file)
      note("artifactPage", where, file)
      return ARTIFACT
    },
    artifact: async (id, name) => {
      if (id !== task.id) return demo.api.artifact(id, name)
      note("artifact", name)
      return ARTIFACT
    },
    evidence: async (id, name) => {
      if (id !== task.id) return demo.api.evidence(id, name)
      note("evidence", name)
      return /\.(png|jpe?g)$/i.test(name)
        ? { name, kind: "image", type: "image/svg+xml", base64: btoa(refusedExportSvg()) }
        : { name, kind: "text", text: `$ bun run test\n✓ ${name}` }
    },
    record: async (id, path) => {
      note("record", id, path)
      return `$ bun run test:e2e tests/builder/org-token.e2e.ts\n✓ 214 calls with the org token`
    },
    putComments: async (id, doc, comments) => {
      if (id !== task.id) return demo.api.putComments(id, doc, comments)
      note("putComments", doc, comments)
      return []
    },
    gate: async (_id, decision, _remark, gateId, _without, ship) => {
      note("gate", decision, gateId, ship)
      return { target: "", decision }
    },
    needSet: async (_id, need, text) => {
      note("needSet", need, text)
      return {} as never
    },
    openFile: async (_id, file, how) => {
      note("openFile", file, how)
    },
    changeAnswer: async (_id, body) => {
      note("changeAnswer", body)
      return { answered: body }
    },
  }
  return {
    api,
    calls,
    named: (name: string) => calls.filter((c) => c.name === name),
    task: () => task,
    set: (next: TaskDetail) => {
      task = next
    },
  }
}
