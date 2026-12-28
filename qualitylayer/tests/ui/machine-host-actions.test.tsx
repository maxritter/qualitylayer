// A machine's page framed in another computer's App runs on a computer the person does not sit at:
// it does not offer Open in editor, Open file, Reveal or the folder dialog, and folders are typed.
// Outside a frame every one of them is offered as it always was.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Config } from "../../src/core/config-values.ts"
import type { Changes } from "../../src/ui/api.ts"
import type { MenuActions, MenuProject } from "../../src/ui/sidebar/ProjectMenu.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { DocPathChip } = await import("../../src/ui/DocPathChip.tsx")
const { FileActions } = await import("../../src/ui/sidebar/FileActions.tsx")
const { TaskMoreMenu } = await import("../../src/ui/shell/TaskMoreMenu.tsx")
const { FilesRecords } = await import("../../src/ui/docs/files/Records.tsx")
const { FilesReviews } = await import("../../src/ui/docs/files/Reviews.tsx")
const { FilesTab } = await import("../../src/ui/docs/FilesTab.tsx")
const { ChangesCard } = await import("../../src/ui/files/ChangesCard.tsx")
const { useProjectMenu } = await import("../../src/ui/sidebar/ProjectMenu.tsx")
const { About } = await import("../../src/ui/settings/About.tsx")
const { ProjectPicker } = await import("../../src/ui/ProjectPicker.tsx")
const { demoTask } = await import("../../src/ui/demo/task/index.ts")
const { offersHostActions } = await import("../../src/ui/machines/framed.ts")

const realParent = Object.getOwnPropertyDescriptor(window, "parent")
afterEach(() => {
  rtl.cleanup()
  if (realParent) Object.defineProperty(window, "parent", realParent)
  else Reflect.deleteProperty(window, "parent")
  window.history.replaceState(null, "", "http://127.0.0.1:41888/")
})
afterAll(() => unmountDom(rtl))

/** Make this page a machine's page framed by this computer's page. */
function framed() {
  window.history.replaceState(
    null,
    "",
    `http://127.0.0.1:41888/?in=machine&parent=${encodeURIComponent("http://127.0.0.1:41888")}`,
  )
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage() {} } })
}

const settle = () => rtl.act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

test("only a page framed by another computer's App withholds host actions", () => {
  expect(offersHostActions()).toBe(true)
  framed()
  expect(offersHostActions()).toBe(false)
  // The same address opened by itself has nobody to frame it: its own computer's page.
  Object.defineProperty(window, "parent", { configurable: true, value: window })
  expect(offersHostActions()).toBe(true)
})

test("a file's actions keep Copy path and lose Open file and Show in folder", () => {
  const task = demoTask("plan-approve")
  const props = {
    detail: task,
    file: { name: "01-plan.md", exists: true },
    api: { openFile: mock(async () => undefined) },
    onCopy: () => {},
  }
  const plain = rtl.render(<FileActions {...props} />)
  expect(plain.getByRole("button", { name: "Open file" })).toBeTruthy()
  expect(plain.getByRole("button", { name: /^Show in/ })).toBeTruthy()
  plain.unmount()

  framed()
  const view = rtl.render(<FileActions {...props} />)
  expect(view.getByRole("button", { name: "Copy path" })).toBeTruthy()
  expect(view.queryByRole("button", { name: "Open file" })).toBeNull()
  expect(view.queryByRole("button", { name: /^Show in/ })).toBeNull()
})

test("the path chip's menu offers no Open file, Show in folder or Open the task folder", async () => {
  const task = demoTask("plan-approve")
  const chip = () => (
    <DocPathChip
      detail={task}
      view="01-plan.md"
      agent={null}
      api={{ openFile: mock(async () => undefined), taskRecords: mock(async () => []) }}
      onCopy={() => {}}
    />
  )
  const plain = rtl.render(chip())
  rtl.fireEvent.click(plain.getByTestId("doc-file-chip"))
  await plain.findByRole("menuitem", { name: "Open file" })
  expect(plain.getByRole("menuitem", { name: "Open the task folder" })).toBeTruthy()
  plain.unmount()
  document.body.innerHTML = ""

  framed()
  const view = rtl.render(chip())
  rtl.fireEvent.click(view.getByTestId("doc-file-chip"))
  await view.findByRole("menuitem", { name: "Copy path" })
  expect(view.getByRole("menuitem", { name: /Copy the task's name/ })).toBeTruthy()
  expect(view.queryByRole("menuitem", { name: "Open file" })).toBeNull()
  expect(view.queryByRole("menuitem", { name: /^Show in/ })).toBeNull()
  expect(view.queryByRole("menuitem", { name: "Open the task folder" })).toBeNull()
})

test("the task's More menu has no Show task folder", async () => {
  const more = () => (
    <TaskMoreMenu
      task={{ ...detail({ id: "t", branch: "feat/x", stage: "implement" }), archived: false }}
      api={{ openFile: mock(async () => undefined) }}
      busy={false}
      triggerRef={{ current: null }}
      onCopy={() => {}}
      onPanel={() => {}}
      onArchive={() => {}}
    />
  )
  const plain = rtl.render(more())
  rtl.fireEvent.click(plain.getByTestId("task-more"))
  await plain.findByRole("menuitem", { name: "Show task folder" })
  plain.unmount()
  document.body.innerHTML = ""

  framed()
  const view = rtl.render(more())
  rtl.fireEvent.click(view.getByTestId("task-more"))
  await view.findByRole("menuitem", { name: /^Copy branch name/ })
  expect(view.queryByRole("menuitem", { name: "Show task folder" })).toBeNull()
})

test("the Records row keeps its counts and loses its Reveal buttons", () => {
  const task = {
    id: "t",
    stage: "implement",
    evidence: [],
    records: [],
    agents: [],
  } as unknown as Parameters<typeof FilesRecords>[0]["task"]
  const api = { openFile: mock(async () => undefined) }
  const plain = rtl.render(<FilesRecords task={task} api={api} />)
  expect(plain.getByRole("button", { name: "Reveal records/" })).toBeTruthy()
  plain.unmount()

  framed()
  const view = rtl.render(<FilesRecords task={task} api={api} />)
  expect(view.getByTestId("records-row")).toBeTruthy()
  expect(view.queryByRole("button", { name: /^Reveal / })).toBeNull()
})

test("a review's row stays and loses its Reveal, and the Plan's pictures are not listed to reveal", () => {
  const task = demoTask("verify")
  const api = { openFile: mock(async () => undefined) }
  const reviews = () => <FilesReviews task={task} view="" onOpen={() => {}} api={api} />
  const plain = rtl.render(reviews())
  expect(plain.getByRole("button", { name: "Reveal reviews/verify.md" })).toBeTruthy()
  plain.unmount()
  const picture = {
    ...task,
    support: { context: "written", assets: ["assets/meter-0123456789ab.png"] },
  } as unknown as typeof task
  const tab = () => (
    <FilesTab
      task={picture}
      view="01-plan.md"
      onOpen={() => {}}
      api={{ ...api, taskArtifacts: mock(async () => null as never) }}
    />
  )
  const files = rtl.render(tab())
  expect(files.getByTestId("support-picture")).toBeTruthy()
  files.unmount()

  framed()
  const view = rtl.render(reviews())
  expect(view.getByRole("button", { name: /Second opinion on the change/ })).toBeTruthy()
  expect(view.queryByRole("button", { name: /^Reveal / })).toBeNull()
  view.unmount()
  const framedFiles = rtl.render(tab())
  expect(framedFiles.getByTestId("support-row")).toBeTruthy()
  expect(framedFiles.queryByTestId("support-picture")).toBeNull()
})

test("the branch card offers no Open in an editor", async () => {
  const read: Changes = { base: "a", head: "b", files: [], commits: [], uncommitted: [], diff: "" }
  const api = {
    changes: mock(async () => read),
    config: mock(async () => ({ editor: "vscode" }) as Config),
    putConfig: mock(async () => ({}) as Config),
    openIn: mock(async () => undefined),
  }
  const card = () => (
    <ChangesCard task={detail({ branch: "feat/usage-billing" })} api={api} version={0} />
  )
  const plain = rtl.render(card())
  await plain.findByTestId("changes-clean")
  expect(plain.getByRole("button", { name: "Open in VS Code" })).toBeTruthy()
  plain.unmount()

  framed()
  const view = rtl.render(card())
  await view.findByTestId("changes-clean")
  expect(view.queryByTestId("open-in")).toBeNull()
  expect(view.getByTestId("card-branch").textContent).toBe("feat/usage-billing")
})

test("a project's menu has no Open in Finder", async () => {
  const project: MenuProject = {
    id: "alpha",
    label: "alpha",
    folder: "/repos/alpha",
    first: true,
    last: true,
  } as unknown as MenuProject
  const actions: MenuActions = {
    rename: () => {},
    color: () => {},
    move: () => {},
    foldOthers: () => {},
    reveal: () => {},
    copyPath: () => {},
    hide: () => {},
  }
  function Menu() {
    const menu = useProjectMenu({ projects: [project], actions, focusHeader: () => {} })
    return (
      <>
        <button type="button" onClick={(event) => menu.open("alpha", event)}>
          options
        </button>
        {menu.node}
      </>
    )
  }
  const plain = rtl.render(<Menu />)
  rtl.fireEvent.click(plain.getByRole("button", { name: "options" }))
  await plain.findByRole("menuitem", { name: "Open in Finder" })
  plain.unmount()
  document.body.innerHTML = ""

  framed()
  const view = rtl.render(<Menu />)
  rtl.fireEvent.click(view.getByRole("button", { name: "options" }))
  await view.findByRole("menuitem", { name: "Copy path" })
  expect(view.queryByRole("menuitem", { name: "Open in Finder" })).toBeNull()
})

test("About's Disk use row shows the size and has no Show in Finder", async () => {
  const api = {
    releases: async () => [],
    diskUse: async () => ({
      ok: true as const,
      bytes: 1024,
      partial: false,
      path: "~/.qualitylayer",
    }),
    revealHome: mock(async () => undefined),
  }
  const about = () => (
    <About
      advisories="online"
      api={api as never}
      updates={
        {
          info: {
            current: "12.0.0",
            available: null,
            notes: null,
            downloaded: false,
            checkedAt: 0,
            state: "idle",
            later: false,
            managed: true,
          },
          line: null,
          sheet: null,
          restart: () => {},
          check: () => {},
          checking: false,
          checkStalled: false,
          openSheet: () => {},
        } as never
      }
      channel="stable"
      onChannel={() => {}}
    />
  )
  const plain = rtl.render(about())
  await settle()
  expect(plain.getByTestId("about-disk").textContent).toContain("in ~/.qualitylayer")
  expect(plain.getByRole("button", { name: /^Show in/ })).toBeTruthy()
  plain.unmount()
  document.body.innerHTML = ""

  framed()
  const view = rtl.render(about())
  await settle()
  expect(view.getByTestId("about-disk").textContent).toContain("in ~/.qualitylayer")
  expect(view.queryByRole("button", { name: /^Show in/ })).toBeNull()
})

test("a framed picker offers no Choose folder: its folder is typed, in the field or the search", async () => {
  const pickProjectFolder = mock(async () => ({ kind: "cancelled" as const }))
  const api = {
    pickProjectFolder,
    projectFolder: mock(async () => ({
      path: "/srv/billing",
      parent: "/srv",
      directories: [],
      truncated: false,
      checkout: "/srv/billing",
      canInitialize: false,
    })),
    chooseProjectFolder: mock(async () => ({
      project: { id: "billing", name: "billing", paths: ["/srv/billing"], lastSeen: 1 },
      path: "/srv/billing",
    })),
  }
  const picker = () => (
    <ProjectPicker
      projects={[]}
      value={null}
      onChange={() => {}}
      api={api}
      canChoose
      disabled={false}
      onBusy={() => {}}
    />
  )
  const plain = rtl.render(picker())
  rtl.fireEvent.click(plain.getByRole("button", { name: /Choose folder/ }))
  await rtl.waitFor(() => expect(pickProjectFolder).toHaveBeenCalledTimes(1))
  plain.unmount()
  document.body.innerHTML = ""

  framed()
  const view = rtl.render(picker())
  expect(view.queryByRole("button", { name: /Choose folder/ })).toBeNull()
  rtl.fireEvent.change(view.getByLabelText("Folder path"), {
    target: { value: "/srv/billing" },
  })
  rtl.fireEvent.click(view.getByRole("button", { name: "Use folder" }))
  await rtl.waitFor(() => expect(api.projectFolder).toHaveBeenCalledWith("/srv/billing"))
  view.unmount()
  document.body.innerHTML = ""

  // A path typed into the folder search is used as it is, not answered "No matching project folders".
  api.projectFolder.mockClear()
  const searched = rtl.render(picker())
  rtl.fireEvent.click(searched.getByRole("combobox", { name: "Project / folder" }))
  const search = await searched.findByLabelText("Search projects or folders")
  rtl.fireEvent.change(search, { target: { value: "/srv/billing" } })
  expect(searched.queryByText("No matching project folders.")).toBeNull()
  rtl.fireEvent.keyDown(search, { key: "Enter" })
  await rtl.waitFor(() => expect(api.projectFolder).toHaveBeenCalledWith("/srv/billing"))
  expect(pickProjectFolder).toHaveBeenCalledTimes(1)
})
