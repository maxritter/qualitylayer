import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Artifact } from "../../src/core/artifact/format.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { stepPageApi } from "../helpers/stepPageApi.ts"

const rtl = await mountDom()
const { TaskArtifactsTab, TaskArtifactView, useTaskArtifacts } = await import(
  "../../src/ui/artifact/TaskArtifact.tsx"
)
const { markSeen } = await import("../../src/ui/artifact/seen.ts")
afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
})

afterAll(() => unmountDom(rtl))

test("task artifact count, freshness and list ignore repository-wide artifacts from an adapter", async () => {
  const world = stepPageApi("plan")
  const own: Artifact = {
    file: "artifacts/teams-settings.html",
    name: "teams-settings",
    scope: "task",
    title: "Teams settings",
    purpose: "Connect Teams",
    changed: null,
    updated: 1,
    sections: [],
    width: null,
    thumb: null,
    comments: 2,
  }
  const project: Artifact[] = Array.from({ length: 30 }, (_, n) => ({
    ...own,
    file: `docs/artifacts/unrelated-${n + 1}.html`,
    name: `unrelated-${n + 1}`,
    title: `Unrelated surface ${n + 1}`,
    scope: "project",
    updated: 50,
  }))
  world.api.taskArtifacts = mock(async () => ({
    task: [own],
    project,
    projectId: "fixture-project",
    projectName: "Fixture project",
  }))
  markSeen({ scope: "task", id: world.task().id }, own)
  const opened = mock()
  function Host() {
    const state = useTaskArtifacts(world.api, world.task(), 1, opened)
    return (
      <div data-count={state.count} data-fresh={state.fresh} data-testid="task-artifact-scope">
        <TaskArtifactsTab state={state} current={null} onOpen={opened} />
      </div>
    )
  }
  const view = rtl.render(<Host />)
  // The artifact's row opens it; its "…" button, named after it, opens the menu.
  await view.findByRole("button", { name: "Actions for teams-settings" })
  expect(view.getByTestId("task-artifact-scope").dataset.count).toBe("1")
  expect(view.getByTestId("task-artifact-scope").dataset.fresh).toBe("false")
  expect(view.getAllByTestId("artifact-row")).toHaveLength(1)
  expect(view.getByTestId("artifacts-tab").textContent).toContain("1")
  expect(view.getByTestId("artifacts-tab").textContent).toContain("2 comments")
  expect(view.queryByText(/Unrelated surface|unrelated-/)).toBeNull()
  expect(view.queryByRole("button", { name: /more/ })).toBeNull()
  rtl.fireEvent.click(view.getByTestId("artifact-row"))
  expect(opened).toHaveBeenCalledWith({ scope: "task", id: world.task().id }, own)
})

test("a removed task draft is not fetched again while its viewer leaves; restoring it resumes reads", async () => {
  const world = stepPageApi("plan")
  const original = await world.api.taskArtifacts(world.task().id)
  const artifact = original.task[0]
  if (!artifact) throw new Error("Missing fixture draft")
  const file = artifact.file
  const back = mock(() => {})
  let listed = original
  let generation = 0
  const read = mock(async (_where: unknown, file: string) => {
    if (!listed.task.some((entry) => entry.file === file)) throw new Error(`404: ${file}`)
    return `<html><body>Draft generation ${generation}</body></html>`
  })
  const api = {
    ...world.api,
    taskArtifacts: async () => listed,
    artifactPage: read,
  }
  function Host({ version }: { version: number }) {
    const state = useTaskArtifacts(api, world.task(), version, () => {})
    return (
      <>
        <span data-testid="listed-drafts">{state.count}</span>
        <TaskArtifactView
          api={api}
          task={world.task()}
          state={state}
          file={file}
          version={version}
          back={{ label: "Back to Plan", onClick: back }}
          rail={{ open: false, onToggle: () => {} }}
          fullScreen={false}
          onFullScreen={() => {}}
          menu={null}
          reload={() => {}}
        />
      </>
    )
  }
  const view = rtl.render(<Host version={1} />)
  await rtl.waitFor(() => expect(view.getByTestId("listed-drafts").textContent).toBe("1"))
  await rtl.waitFor(() =>
    expect(view.getByTestId("artifact-page-frame").getAttribute("srcdoc")).toContain(
      "Draft generation 0",
    ),
  )
  const before = read.mock.calls.length
  listed = { ...original, task: [] }
  view.rerender(<Host version={2} />)
  await rtl.waitFor(() => expect(view.getByTestId("listed-drafts").textContent).toBe("0"))
  await rtl.act(async () => {})
  expect(read).toHaveBeenCalledTimes(before)
  expect(back).toHaveBeenCalledTimes(1)
  generation = 1
  listed = original
  view.rerender(<Host version={3} />)
  await rtl.waitFor(() =>
    expect(view.getByTestId("artifact-page-frame").getAttribute("srcdoc")).toContain(
      "Draft generation 1",
    ),
  )
  expect(read.mock.calls.length).toBeGreaterThan(before)
})

test("a link to a sibling page still offers the whole task draft menu", async () => {
  const world = stepPageApi("plan")
  const original = await world.api.taskArtifacts(world.task().id)
  const draft = original.task[0]
  if (!draft) throw new Error("Missing draft")
  const file = "artifacts/flow/cart.html"
  const folder = {
    ...draft,
    file: "artifacts/flow/index.html",
    pages: [{ file, page: "cart.html", title: "Cart", thumb: null }],
  }
  const api = {
    ...world.api,
    taskArtifacts: async () => ({ ...original, task: [folder] }),
    artifactPage: async () => "<html><body>Cart</body></html>",
  }
  function Host() {
    const state = useTaskArtifacts(api, world.task(), 0, () => {})
    return (
      <TaskArtifactView
        api={api}
        task={world.task()}
        state={state}
        file={file}
        version={0}
        back={{ label: "Plan", onClick: () => {} }}
        rail={{ open: false, onToggle: () => {} }}
        fullScreen={false}
        onFullScreen={() => {}}
        menu={null}
        reload={() => {}}
      />
    )
  }
  const view = rtl.render(<Host />)
  await view.findByTestId("artifact-page-frame")
  rtl.fireEvent.click(view.getByRole("button", { name: "More: this artifact" }))
  const menu = await view.findByRole("menu")
  for (const name of ["Rename…", "Duplicate…", "Delete…"])
    expect(rtl.within(menu).queryByRole("menuitem", { name })).toBeTruthy()
})

test("a text edited where nobody works is done, not sent; with an agent at work it is sent", async () => {
  const world = stepPageApi("plan")
  const realFetch = globalThis.fetch
  const edited = {
    ...{ ok: true, revision: "r2", locked: null, units: [], canUndo: true, canRedo: false },
    changes: [{ under: "", before: "Pay per seat", after: "Pay per request" }],
  }
  globalThis.fetch = Object.assign(
    async (...call: Parameters<typeof fetch>) =>
      /\/edit(\?|$)/.test(String(call[0])) ? Response.json(edited) : realFetch(...call),
    { preconnect: realFetch.preconnect },
  )
  const session = {
    ...{ agent: "codex", phase: "plan", state: "busy", checkout: "/fixture" },
    ...{ since: Date.now(), heartbeat: Date.now() },
  }
  try {
    for (const [now, label] of [
      [null, "Done"],
      [session, "Done and send"],
    ] as const) {
      const task = { ...world.task(), session: now } as ReturnType<typeof world.task>
      const file = (await world.api.taskArtifacts(task.id)).task[0]?.file ?? ""
      function Host() {
        const state = useTaskArtifacts(world.api, task, 0, () => {})
        return (
          <TaskArtifactView
            api={world.api}
            task={task}
            state={state}
            file={file}
            version={0}
            back={{ label: "Plan", onClick: () => {} }}
            rail={{ open: false, onToggle: () => {} }}
            fullScreen={false}
            onFullScreen={() => {}}
            menu={null}
            request={() => ({}) as never}
            reload={() => {}}
          />
        )
      }
      const view = rtl.render(<Host />)
      await view.findByTestId("artifact-page-frame")
      rtl.fireEvent.click(await view.findByTestId("artifact-edit"))
      await rtl.waitFor(() => expect(view.getByTestId("edit-count").textContent).toBe("1 edit"))
      expect(view.getByTestId("edit-done").textContent).toBe(label)
      view.unmount()
    }
  } finally {
    globalThis.fetch = realFetch
  }
})
