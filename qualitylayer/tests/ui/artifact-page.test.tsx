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

test("a task's artifact has no Full size control and keeps the viewer's own controls", async () => {
  const view = rtl.render(<Host first="artifacts/settings.html" />)
  const bar = rtl.within(await view.findByRole("toolbar", { name: "Artifact" }))
  expect(view.queryByRole("button", { name: /full size/i })).toBeNull()
  // The task's header has the way back; the artifact's tools stand in the same row.
  expect(
    rtl.within(view.getByTestId("task-head")).getByRole("button", { name: /Back to/ }),
  ).toBeTruthy()
  for (const name of [
    "Zoom out",
    "Zoom in",
    "Light",
    "Dark",
    "Desktop",
    "Phone",
    "More artifact tools",
  ])
    expect(bar.getByRole("button", { name })).toBeTruthy()
  // View is no fixed control any more, and there is no full-screen button.
  expect(bar.queryByRole("button", { name: "View" })).toBeNull()
  expect(bar.queryByRole("button", { name: "Full screen" })).toBeNull()
  // Nothing is folded while the names fit.
  expect(bar.queryByRole("button", { name: "More view options" })).toBeNull()
  expect(bar.getByRole("button", { name: "Light" }).getAttribute("aria-pressed")).toBe("true")
  rtl.fireEvent.click(bar.getByRole("button", { name: "Dark" }))
  expect(bar.getByRole("button", { name: "Dark" }).getAttribute("aria-pressed")).toBe("true")
  // The right sidebar's button is the header's, not a second one in the viewer's bar.
  expect(bar.queryByTestId("sidebar-button")).toBeNull()
  expect(view.getAllByTestId("sidebar-button")).toHaveLength(1)
})

test("the right sidebar's button is in the same place on an artifact page as on a step page", async () => {
  const step = rtl.render(<Host first="01-plan.md" />)
  await step.findByTestId("sidebar-button")
  expect(step.getByRole("button", { name: "Linked ideas" })).not.toBeNull()
  const onStep = toggleAt(step.container)
  step.unmount()
  const artifact = rtl.render(<Host first="artifacts/settings.html" />)
  await artifact.findByRole("toolbar", { name: "Artifact" })
  // The task's own tools wait on the step page while the artifact's stand in the header.
  expect(artifact.queryByRole("button", { name: "Linked ideas" })).toBeNull()
  expect(toggleAt(artifact.container)).toEqual(onStep)
})
