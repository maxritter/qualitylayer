// A task's artifact opens under the shell's own header, as a step page does: no Full size control
// anywhere, the viewer's bar keeps return, zoom, theme and viewport, and the right sidebar's button
// is the shell's, in the shell's place, on an artifact page as on a step page.

import { afterAll, afterEach, expect, test } from "bun:test"
import { useState } from "react"
import { type DocRole, taskFiles } from "../../src/core/docs/names.ts"
import type { DocEntry } from "../../src/server/api.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { TaskView } = await import("../../src/ui/TaskView.tsx")

import type { Api, Artifact } from "../../src/ui/api.ts"

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
  localStorage.clear()
})
afterAll(() => unmountDom(rtl))

const SLUG = "2026-09-18-add-version-flag"

const entry = (name: string, label: string): DocEntry => ({
  name,
  label,
  exists: true,
  status: "draft",
  approved: false,
})

const settings: Artifact = {
  file: "artifacts/settings.html",
  name: "settings",
  scope: "task",
  title: "Settings",
  purpose: "The settings page, with its three tabs",
  changed: "The tabs are on the left now",
  updated: 5_000,
  sections: [{ label: "1 General", id: "general" }],
  width: null,
  thumb: null,
  comments: 0,
}

const api = {
  taskArtifacts: async () => ({
    task: [settings],
    project: [],
    projectId: "proj",
    projectName: "x",
  }),
  artifactPage: async () => "<p>the artifact</p>",
  artifactComment: async () => ({}),
  artifactResolve: async () => {},
  artifactOpen: async () => {},
  doc: async (_id: string, name: string) => ({
    name,
    markdown: `# Title\n\nThe text of ${name}.`,
    validation: { valid: true, errors: [] },
  }),
  putComments: async () => [],
  artifact: async () => "<p>page</p>",
  evidence: async () => ({ name: "x", kind: "text", text: "" }),
  cost: async () => ({ steps: [], helpers: [], total: { all: 0, usd: 1 }, missing: 0, note: "" }),
} as unknown as Api

const there = new Set<DocRole>(["plan"])
const task = detail({
  slug: SLUG,
  docs: [entry("01-plan.md", "Plan")],
  files: taskFiles("fixture", SLUG, "feature", (role) => there.has(role)),
  stage: "plan",
  action: "review",
  gate: pendingGate("01-plan.md"),
  dir: `/repo/docs/plans/${SLUG}`,
  session: {
    agent: "claude-code",
    phase: "plan",
    state: "waiting",
    heartbeat: Date.now(),
    since: Date.now() - 60_000,
    checkout: "/repo",
  },
})

function Host({ first }: { first: string }) {
  const [doc, setDoc] = useState(first)
  const [rail, setRail] = useState(false)
  return (
    <TaskView
      task={task}
      doc={doc}
      version={1}
      theme="qualitylayer"
      api={api}
      go={(route) => {
        if (route.view === "task") setDoc(route.doc ?? first)
      }}
      reload={() => {}}
      onCopy={() => {}}
      railOpen={rail}
      onRail={setRail}
    />
  )
}

/** Where the right sidebar's button sits: the test id of what holds it, and that no control follows it. */
function toggleAt(root: HTMLElement) {
  const button = root.querySelector<HTMLElement>('[data-testid="sidebar-button"]')
  if (button === null) throw new Error("the page has no right sidebar button")
  const parent = button.parentElement as HTMLElement
  return {
    holder: parent.closest("[data-testid]")?.getAttribute("data-testid"),
    followed: button.nextElementSibling?.querySelector("button") !== undefined,
  }
}

test("a task's own two rows hold its artifact: the way back, zoom, theme, Edit and Share", async () => {
  const view = rtl.render(<Host first="artifacts/settings.html" />)
  await view.findByTestId("artifact-page-frame")
  // No second bar: the viewer's own row is only for the Library.
  expect(view.queryByRole("toolbar", { name: "Artifact" })).toBeNull()
  const head = rtl.within(view.getByTestId("task-head"))
  expect(head.getByRole("button", { name: /Back to/ })).toBeTruthy()
  const rows = rtl.within(view.getByTestId("interaction-topbar"))
  for (const name of ["Zoom out", "Zoom in", "Edit", "Share"])
    expect(await rows.findByRole("button", { name })).toBeTruthy()
  rtl.fireEvent.click(rows.getByRole("button", { name: "Light page. Switch to dark" }))
  expect(view.getByTestId("artifact-page-frame").getAttribute("data-theme")).toBe("dark")
  expect(view.getAllByTestId("sidebar-button")).toHaveLength(1)
})

test("the right sidebar's button is in the same place on an artifact page as on a step page", async () => {
  const step = rtl.render(<Host first="01-plan.md" />)
  await step.findByTestId("sidebar-button")
  const onStep = toggleAt(step.container)
  step.unmount()
  const artifact = rtl.render(<Host first="artifacts/settings.html" />)
  await artifact.findByTestId("artifact-page-frame")
  expect(toggleAt(artifact.container)).toEqual(onStep)
})
