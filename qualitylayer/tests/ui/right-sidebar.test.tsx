// The task page's right sidebar (Comments | Artifacts), the header that goes with it, an artifact open full
// size and the reader of a file opened by its link: the tabs, closing to nothing and coming back,
// opening by itself for a teammate's new comment or question (once, never while typing, never for the
// build's own notes), the Artifacts tab's groups and rows, the artifact's thin bar, comment mode and its
// comments in the Comments tab, the header's file chip and its menu, and the slim bar above a file.

import { afterAll, afterEach, describe, expect, mock, spyOn, test } from "bun:test"
import { useState } from "react"
import { toast } from "sonner"
import { type DocRole, taskFiles } from "../../src/core/docs/names.ts"
import type { DocEntry } from "../../src/server/api.ts"
import type { ClipboardCopy } from "../../src/ui/clipboard.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { TaskView } = await import("../../src/ui/TaskView.tsx")
const { TaskWorkspace } = await import("../../src/ui/interaction/TaskWorkspace.tsx")
const { DocPathChip } = await import("../../src/ui/DocPathChip.tsx")
const { YourTurn } = await import("../../src/ui/turn/YourTurn.tsx")
const { setDocumentFullSize } = await import("../../src/ui/docs/mode.ts")
const { api: liveApi, interactionApi } = await import("../../src/ui/api.ts")

import type { Api, Artifact, Comment } from "../../src/ui/api.ts"
import type { Route } from "../../src/ui/hooks.ts"

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
  artifacts = { task: [], project: [] }
  localStorage.clear()
  setDocumentFullSize(false)
})
afterAll(() => unmountDom(rtl))

const SLUG = "2026-09-18-add-version-flag"
const ID = "proj~2026-09-18-add-version-flag"

const entry = (name: string, label: string): DocEntry => ({
  name,
  label,
  exists: true,
  status: "draft",
  approved: false,
})

const session = {
  agent: "claude-code",
  phase: "plan",
  state: "waiting" as const,
  heartbeat: Date.now(),
  since: Date.now() - 60_000,
  checkout: "/repo",
}

/** A task at its Plan gate: the Plan is on disk. */
const planTask = (patch: Parameters<typeof detail>[0] = {}) => {
  const there = new Set<DocRole>(["plan"])
  return detail({
    slug: SLUG,
    docs: [
      entry("01-plan.md", "Plan"),
      { name: "02-implement.md", label: "Implement", exists: false, status: "", approved: false },
    ],
    files: taskFiles("fixture", SLUG, "feature", (role) => there.has(role)),
    stage: "plan",
    action: "review",
    gate: pendingGate("01-plan.md"),
    dir: `/repo/docs/plans/${SLUG}`,
    session,
    me: { name: "Max Ritter", email: "max@acme.test" },
    ...patch,
  })
}

const comment = (patch: Partial<Comment> = {}): Comment => ({
  id: "c1",
  doc: "02-implement.md",
  quote: "",
  remark: "Split this contract.",
  created: 1_000,
  ...patch,
})

const openFile = mock(async (_id: string, _file: string, _how: string) => {})
const requestRevision = mock(
  async (_id: string, _decision: string, _remark?: string, _gate?: string) => ({}),
)
const artifactComment = mock(
  async (_where: unknown, _file: string, _remark: string, _spot?: unknown) => ({}) as Comment,
)
const artifactResolve = mock(async (_where: unknown, _file: string, _id: string) => {})

const artifact = (patch: Partial<Artifact> = {}): Artifact => ({
  file: "artifacts/settings.html",
  name: "settings",
  scope: "task",
  title: "Settings",
  purpose: "The settings page, with its three tabs",
  changed: "The tabs are on the left now",
  updated: 5_000,
  sections: [
    { label: "1 General", id: "general" },
    { label: "2 Billing", id: "billing" },
  ],
  width: null,
  thumb: null,
  comments: 0,
  ...patch,
})
let artifacts: { task: Artifact[]; project: Artifact[] } = { task: [], project: [] }
const api = {
  taskArtifacts: async () => ({ ...artifacts, projectId: "proj", projectName: "fixture" }),
  artifactPage: async () => "<p>the artifact</p>",
  artifactComment,
  artifactResolve,
  artifactOpen: async () => {},
  sections: async () => null,
  doc: async (_id: string, name: string) => ({
    name,
    markdown: `# Title\n\nThe text of ${name}.`,
    validation: { valid: true, errors: [] },
  }),
  putComments: async () => [],
  gate: requestRevision,
  artifact: async () => "<p>page</p>",
  evidence: async () => ({ name: "x", kind: "text", text: "" }),
  changes: async () => ({
    base: "a",
    head: "b",
    files: [],
    commits: [],
    uncommitted: [],
    diff: "",
  }),
  fileDiff: async () => "",
  cost: async () => ({ steps: [], helpers: [], total: { all: 0, usd: 1 }, missing: 0, note: "" }),
  openFile,
} as unknown as Api

type Task = ReturnType<typeof detail>

/** The page as the App keeps it: the address and the sidebar's open state live above the view. */
function Host({
  task,
  first,
  open: initially = false,
  autoOpen,
  onCopy = () => {},
  onRoute = () => {},
  onNavigation = () => {},
}: {
  task: Task
  first: string
  open?: boolean
  autoOpen?: boolean
  onCopy?: ClipboardCopy
  onRoute?: (doc: string) => void
  onNavigation?: (route: Route) => void
}) {
  const [doc, setDoc] = useState(first)
  const [rail, setRail] = useState(initially)
  return (
    <TaskView
      task={task}
      doc={doc}
      version={1}
      theme="qualitylayer"
      api={api}
      go={(route) => {
        onNavigation(route)
        if (route.view !== "task") return
        onRoute(route.doc ?? first)
        setDoc(route.doc ?? first)
      }}
      reload={() => {}}
      onCopy={onCopy}
      railOpen={rail}
      onRail={setRail}
      {...(autoOpen !== undefined ? { autoOpen } : {})}
    />
  )
}

const render = async (task: Task, doc: string, props: Partial<Parameters<typeof Host>[0]> = {}) => {
  let view!: ReturnType<typeof rtl.render>
  await rtl.act(async () => {
    view = rtl.render(<Host task={task} first={doc} {...props} />)
  })
  return view
}
const click = async (...args: Parameters<typeof rtl.fireEvent.click>) => {
  await rtl.act(async () => {
    rtl.fireEvent.click(...args)
  })
}

const rail = (view: ReturnType<typeof rtl.render>) =>
  view.getByTestId("task-view").dataset.rail as "open" | "closed"
const sidebar = (view: ReturnType<typeof rtl.render>) => {
  const carriers = view.container.querySelectorAll<HTMLElement>(
    '[data-testid="right-sidebar"], [data-testid="artifact-side"]',
  )
  expect(carriers).toHaveLength(1)
  return rtl.within(carriers[0] as HTMLElement)
}

test("a Plan being written keeps its draft without a duplicate body activity feed", () => {
  const props = {
    task: planTask({ gate: null, items: [], action: null }),
    view: "01-plan.md",
    api: liveApi,
    theme: "light",
    version: 0,
    onCopy: () => {},
    reload: () => {},
    step: {},
    live: {},
  } as unknown as import("../../src/ui/interaction/props.ts").TaskSurfaceProps
  const read = spyOn(interactionApi, "task").mockRejectedValue(new Error("No remote test service"))
  const view = rtl.render(
    <TaskWorkspace now={<YourTurn {...props} />}>
      <p>The draft Plan</p>
    </TaskWorkspace>,
  )
  expect(view.queryByTestId("agent-work")).toBeNull()
  expect(view.getByText("The draft Plan")).toBeTruthy()
  expect(view.queryByTestId("interaction-work")).toBeNull()
  read.mockRestore()
})

describe("the sidebar's tabs", () => {
  test("the header's sidebar button opens the sidebar on Files", async () => {
    const view = await render(
      planTask({ session: null, comments: [comment({ doc: "01-plan.md" })] }),
      "01-plan.md",
    )
    expect(rail(view)).toBe("closed")
    await click(view.getByTestId("sidebar-button"))
    expect(rail(view)).toBe("open")
    expect(view.getByTestId("right-sidebar").dataset.tab).toBe("files")
  })
})

describe("closed to nothing, and back", () => {
  test("a narrow window shows the sidebar as a sheet that covers the header: its own cross closes it", async () => {
    const before = window.innerWidth
    window.innerWidth = 600
    try {
      const view = await render(planTask(), "01-plan.md", { open: true })
      const close = await rtl.waitFor(() => {
        const found = rtl.within(document.body).getByTestId("sidebar-close")
        expect(found.getAttribute("aria-label")).toBe("Close the sidebar")
        return found
      })
      expect(rtl.within(document.body).getAllByTestId("sidebar-close")).toHaveLength(1)
      await click(close)
      await rtl.waitFor(() =>
        expect(rtl.within(document.body).queryByTestId("sidebar-close") === null).toBe(true),
      )
      expect(view.getByTestId("task-view").dataset.rail).toBe("closed")
    } finally {
      window.innerWidth = before
    }
  })
})

describe("artifacts under Files", () => {
  const shelf = async (view: ReturnType<typeof rtl.render>) => {
    await click(sidebar(view).getByRole("tab", { name: /Files/ }))
    return rtl.within(await view.findByTestId("artifacts-tab"))
  }

  test("compact artifact rows keep file identities, comments, sharing wording and task/project destinations", async () => {
    artifacts = {
      task: [artifact({ comments: 2, inPlan: true })],
      project: [
        artifact({
          file: "docs/artifacts/onboarding.html",
          name: "onboarding",
          scope: "project",
          title: "Onboarding",
          purpose: "The first run",
          changed: null,
        }),
      ],
    }
    const onNavigation = mock((_route: Route) => {})
    const view = await render(planTask(), "01-plan.md", { open: true, onNavigation })
    const tab = await shelf(view)
    await tab.findByRole("button", {
      name: "settings 2 comments",
    })
    expect(view.getByTestId("artifacts-tab").textContent).toContain("1")
    expect(tab.queryAllByTestId("artifact-group")).toHaveLength(0)
    const [taskRow] = tab.getAllByTestId("artifact-row")
    expect(tab.getAllByTestId("artifact-row")).toHaveLength(1)
    expect(taskRow?.dataset.file).toBe("artifacts/settings.html")
    expect(taskRow?.getAttribute("title")).toBe("Settings · artifacts/settings.html")
    // The name, a blue dot (nothing to draft on: it is new) and the comments; no purpose, date or step.
    expect(taskRow?.textContent).toBe("settings2 comments")
    expect(taskRow?.querySelector("[data-testid=artifact-new]")?.getAttribute("title")).toBe(
      "New · not in the Library",
    )
    expect(tab.queryByRole("button", { name: "onboarding" })).toBeNull()
    expect(taskRow?.querySelector(".lucide-image")).toBeTruthy()
    expect(tab.queryByText(/The settings page|Updated|Shown in the Plan|What changed/)).toBeNull()
    await click(taskRow as HTMLElement)
    expect(onNavigation).toHaveBeenLastCalledWith({
      view: "task",
      id: ID,
      doc: "artifacts/settings.html",
    })
  })

  test("a row opens its artifact full size; looked at, it is no longer new", async () => {
    artifacts = { task: [artifact()], project: [] }
    const onRoute = mock((_doc: string) => {})
    const view = await render(planTask(), "01-plan.md", { open: true, onRoute })
    const tab = await shelf(view)
    await click(await tab.findByRole("button", { name: /^settings/ }))
    expect(onRoute).toHaveBeenLastCalledWith("artifacts/settings.html")
    expect(await view.findByTestId("artifact-page")).toBeTruthy()
    await rtl.waitFor(() => expect(view.queryByTestId("artifacts-new") === null).toBe(true))
  })

  test("with no artifact yet, Files names the planning context without adding an empty row", async () => {
    const view = await render(planTask(), "01-plan.md", { open: true })
    const tab = await shelf(view)
    expect((await tab.findByTestId("artifacts-empty")).textContent).toContain(
      "Drawn while planning, when a question or decision needs one.",
    )
    expect(view.getByTestId("artifacts-tab").textContent).toContain("none yet")
    expect(tab.queryAllByTestId("artifact-row")).toHaveLength(0)
  })
})

describe("the header", () => {
  test("the file menu retains native file and task-folder actions", async () => {
    const onCopy = mock((_t: string, _n: string) => {})
    openFile.mockClear()
    const ok = spyOn(toast, "success").mockImplementation((() => "") as never)
    const view = rtl.render(
      <DocPathChip
        detail={planTask()}
        view="01-plan.md"
        agent={null}
        api={api}
        onCopy={onCopy}
        compact
      />,
    )
    const chip = view.getByTestId("doc-file-chip")
    expect(chip.getAttribute("aria-label")).toBe("File actions for 01-plan.md")
    expect(chip.getAttribute("aria-haspopup")).toBe("menu")
    const openMenu = async () => {
      await rtl.act(async () => {
        rtl.fireEvent.click(chip)
      })
      return rtl.within(await rtl.screen.findByTestId("file-chip-menu"))
    }
    let menu = await openMenu()
    expect(menu.getByTestId("doc-full-path").textContent).toBe(
      `/repo/docs/plans/${SLUG}/01-plan.md`,
    )
    await click(menu.getByRole("menuitem", { name: "Copy path" }))
    expect(onCopy).toHaveBeenCalledWith(`/repo/docs/plans/${SLUG}/01-plan.md`, "Copied the path")
    menu = await openMenu()
    await click(menu.getByRole("menuitem", { name: "Open file" }))
    await rtl.waitFor(() => expect(openFile).toHaveBeenLastCalledWith(ID, "01-plan.md", "open"))
    menu = await openMenu()
    await click(
      menu.getByRole("menuitem", { name: /Show in Finder|Show in File Explorer|Show in folder/ }),
    )
    await rtl.waitFor(() => expect(openFile).toHaveBeenLastCalledWith(ID, "01-plan.md", "reveal"))
    menu = await openMenu()
    await click(menu.getByRole("menuitem", { name: "Open the task folder" }))
    await rtl.waitFor(() => expect(openFile).toHaveBeenLastCalledWith(ID, ".", "folder"))
    menu = await openMenu()
    expect(menu.getByRole("menuitem", { name: /Copy the task's name/ }).textContent).toContain(
      "for QualityLayer",
    )
    await click(menu.getByRole("menuitem", { name: /Copy the task's name/ }))
    expect(onCopy).toHaveBeenLastCalledWith(SLUG, "Copied the task's name")
    ok.mockRestore()
  })
})
