// ⌘K as a component: it opens from the keyboard, leads with actions, answers ⌘1 to ⌘9 for the
// projects, finds tasks and the open task's files, and hands every choice to the App.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { useEffect } from "react"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { summary } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
// The box draws its keys for the platform; these suites run as on the Mac.
Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true })
const { useState } = await import("react")
const { CommandBox } = await import("../../src/ui/kit/CommandBox.tsx")
const { useCommandKeys } = await import("../../src/ui/kit/command-keys.ts")
const { TooltipProvider } = await import("../../src/ui/components/ui/tooltip.tsx")
const { useOpenedCode } = await import("../../src/ui/review-workspace/open.ts")

afterEach(() => {
  rtl.cleanup()
  window.history.replaceState(null, "", "/")
})
afterAll(() => unmountDom(rtl))

const tasks = [
  summary({
    id: "p~a",
    project: "p",
    projectName: "pilot-shell",
    title: "Settings cleanup",
    stage: "verify",
    verifyMode: "yours",
    action: "final",
  }),
  summary({
    id: "p~b",
    project: "p",
    projectName: "pilot-shell",
    title: "Shared memory system",
    stage: "plan",
    session: {
      agent: "codex",
      phase: "plan",
      state: "busy",
      heartbeat: Date.now(),
      since: 1,
      checkout: "/r",
    },
  }),
  summary({
    id: "q~c",
    project: "q",
    projectName: "other",
    title: "Dark mode",
    stage: "implement",
  }),
]
const projects = [
  { id: "p", name: "pilot-shell", paths: ["/code/pilot-shell"], lastSeen: 2 },
  { id: "q", name: "other", paths: ["/code/other"], lastSeen: 1 },
]
type Spies = {
  go: ReturnType<typeof mock>
  onFilter: ReturnType<typeof mock>
  onSearch: ReturnType<typeof mock>
  onNewTask: ReturnType<typeof mock>
  onToggleTheme: ReturnType<typeof mock>
  loadFiles: ReturnType<typeof mock>
}
const spies = (): Spies => ({
  go: mock((_route: unknown) => {}),
  onFilter: mock((_patch: unknown) => {}),
  onSearch: mock(async (_q: string) => [] as never[]),
  onNewTask: mock((_project: string) => {}),
  onToggleTheme: mock(() => {}),
  loadFiles: mock(async (_id: string) => [
    { path: "docs/plans/x/01-plan.md", view: "01-plan.md" },
    { path: "services/invoicing/src/proration.ts", view: "changes" },
  ]),
})

/** The box on a page that opens it with the shortcut, as the App does. */
function Host({
  on,
  route = { view: "home" },
}: {
  on: Spies
  route?: Parameters<typeof CommandBox>[0]["route"]
}) {
  const [open, setOpen] = useState(false)
  useCommandKeys({ open: () => setOpen(true), usage: () => {}, newTask: () => {} })
  return (
    <TooltipProvider>
      <CommandBox
        open={open}
        onOpenChange={setOpen}
        tasks={tasks}
        projects={projects}
        onSearch={on.onSearch as never}
        go={on.go as never}
        filter={{ need: "", agent: "", project: "" }}
        onFilter={on.onFilter as never}
        route={route}
        onNewTask={on.onNewTask as never}
        onToggleTheme={on.onToggleTheme as never}
        loadFiles={on.loadFiles as never}
      />
    </TooltipProvider>
  )
}
const body = () => rtl.within(document.body)
const input = () => body().getByRole("combobox") as HTMLInputElement
const options = () => body().getAllByRole("option")
const optionNamed = (name: RegExp) => {
  const found = options().find((o) => name.test(o.textContent ?? ""))
  if (found === undefined) throw new Error(`no option ${name}`)
  return found
}
async function openBox(
  on: Spies,
  props: Parameters<typeof Host>[0] extends infer P ? Partial<P> : never = {},
) {
  rtl.render(<Host on={on} {...props} />)
  rtl.fireEvent.keyDown(window, { key: "k", metaKey: true })
  await rtl.waitFor(() => expect(input()).toBeDefined())
}
const closed = () => rtl.waitFor(() => expect(body().queryByRole("combobox") === null).toBe(true))
const onTask = { view: "task", id: "p~a", doc: null } as const

describe("opening and closing", () => {
  test("⌘K opens it from anywhere, Ctrl+K stays text editing on the Mac, and Esc closes it", async () => {
    rtl.render(<Host on={spies()} />)
    expect(body().queryByRole("combobox")).toBeNull()
    rtl.fireEvent.keyDown(window, { key: "k", metaKey: true })
    await rtl.waitFor(() => expect(input()).toBeDefined())
    rtl.fireEvent.keyDown(input(), { key: "Escape" })
    await closed()
    rtl.fireEvent.keyDown(window, { key: "k", ctrlKey: true })
    expect(body().queryByRole("combobox")).toBeNull()
    rtl.fireEvent.keyDown(window, { key: "k", metaKey: true })
    await rtl.waitFor(() => expect(input()).toBeDefined())
  })

  test("Esc is named in the footer only, never in the field", async () => {
    await openBox(spies())
    const field = input().parentElement as HTMLElement
    expect(field.textContent).toBe("")
    expect(body().getByTestId("command-foot").textContent).toContain("esc")
    expect(body().getByTestId("command-foot").textContent).not.toContain("/ Files")
  })

  test("the footer names the file prefix only on a task", async () => {
    await openBox(spies(), { route: onTask })
    expect(body().getByTestId("command-foot").textContent).toContain("/ Files")
  })
})

describe("what it lists", () => {
  test("leads with actions, then projects with ⌘1 to ⌘9, then tasks with their agent", async () => {
    // The installed App's window says so in its address; only there ⇧⌘N is named.
    window.history.replaceState(null, "", "/?in=app")
    await openBox(spies())
    const groups = body()
      .getAllByRole("group")
      .map((g) => g.getAttribute("aria-labelledby"))
    expect(groups).toHaveLength(3)
    const names = options().map((o) => o.textContent ?? "")
    expect(names[0]).toContain("New task…")
    expect(names[0]).toContain("⇧⌘N")
    expect(names.findIndex((n) => n.includes("Settings › Usage"))).toBeLessThan(
      names.findIndex((n) => n.includes("pilot-shell")),
    )
    expect(optionNamed(/pilot-shell\/code/).textContent).toContain("⌘1")
    expect(optionNamed(/other\/code/).textContent).toContain("⌘2")
    const shared = optionNamed(/Shared memory system/)
    expect(rtl.within(shared).getByRole("img", { name: "Codex" })).toBeDefined()
    expect(rtl.within(shared).getByRole("img", { name: "pilot-shell" })).toBeDefined()
  })

  test("a task on the page is not offered, nor is the page itself", async () => {
    await openBox(spies(), { route: onTask })
    expect(options().some((o) => o.textContent?.includes("Settings cleanup"))).toBe(false)
    rtl.fireEvent.change(input(), { target: { value: "›" } })
    expect(options().some((o) => o.textContent?.startsWith("Home"))).toBe(true)
    expect(optionNamed(/New task in pilot-shell/)).toBeDefined()
  })

  test("a long name stays one line and is in the row's title", async () => {
    const long = "A very long task title ".repeat(8).trim()
    rtl.render(
      <TooltipProvider>
        <CommandBox
          open
          onOpenChange={() => {}}
          tasks={[summary({ id: "p~l", title: long, stage: "plan" })]}
          projects={[]}
          onSearch={async () => []}
          go={() => {}}
          filter={{ need: "", agent: "", project: "" }}
          onFilter={() => {}}
        />
      </TooltipProvider>,
    )
    const row = optionNamed(/A very long task title/)
    expect(row.getAttribute("title")).toContain(long)
  })
})

describe("what it does", () => {
  test("typing finds a task by name, and Enter opens it", async () => {
    const on = spies()
    await openBox(on)
    rtl.fireEvent.change(input(), { target: { value: "shared mem" } })
    await rtl.waitFor(() =>
      expect(options().some((o) => o.textContent?.includes("Shared memory system"))).toBe(true),
    )
    expect(options().some((o) => o.textContent?.includes("Dark mode"))).toBe(false)
    rtl.fireEvent.keyDown(input(), { key: "Enter" })
    expect(on.go).toHaveBeenCalledWith({ view: "task", id: "p~b", doc: null })
    await closed()
  })

  test("the arrow keys move through the list, and a Settings entry jumps there", async () => {
    const on = spies()
    await openBox(on)
    rtl.fireEvent.change(input(), { target: { value: "about" } })
    await rtl.waitFor(() => expect(options()[0]?.textContent).toContain("About"))
    rtl.fireEvent.keyDown(input(), { key: "Enter" })
    expect(on.go).toHaveBeenCalledWith({ view: "settings", tab: "about" })
  })

  test("↓ and ↑ move the chosen row and wrap", async () => {
    await openBox(spies())
    const selected = () => options().findIndex((o) => o.getAttribute("aria-selected") === "true")
    expect(selected()).toBe(0)
    rtl.fireEvent.keyDown(input(), { key: "ArrowUp" })
    expect(selected()).toBe(options().length - 1)
    rtl.fireEvent.keyDown(input(), { key: "ArrowDown" })
    expect(selected()).toBe(0)
  })

  test("it also finds a task by what its plan says, through the server's search", async () => {
    const on = spies()
    on.onSearch = mock(async (_q: string) => [
      {
        id: "q~c",
        task: "dark-mode",
        title: "Dark mode",
        projectName: "other",
        status: "implement",
        match: "the Fable 5.1 palette",
        readonly: false,
      },
    ]) as never
    await openBox(on)
    rtl.fireEvent.change(input(), { target: { value: "fable" } })
    await rtl.waitFor(() =>
      expect(options().some((o) => o.textContent?.includes("mentions the Fable 5.1 palette"))).toBe(
        true,
      ),
    )
    expect(on.onSearch).toHaveBeenCalledWith("fable")
  })

  test("⌘1 picks the first project: it filters the list to it and goes Home", async () => {
    const on = spies()
    await openBox(on)
    rtl.fireEvent.keyDown(input(), { key: "2", metaKey: true })
    expect(on.onFilter).toHaveBeenCalledWith({ project: "q", need: "", agent: "" })
    expect(on.go).toHaveBeenCalledWith({ view: "home" })
    await closed()
  })

  test("a ⌘ digit with no project in that row does nothing, and does not reach the page", async () => {
    const on = spies()
    await openBox(on)
    const reached = mock((_event: Event) => {})
    window.addEventListener("keydown", reached)
    try {
      rtl.fireEvent.keyDown(input(), { key: "7", metaKey: true })
    } finally {
      window.removeEventListener("keydown", reached)
    }
    expect(on.onFilter).not.toHaveBeenCalled()
    expect(reached).not.toHaveBeenCalled()
    expect(input()).toBeDefined()
    // A bare digit is just text.
    rtl.fireEvent.keyDown(input(), { key: "7" })
    expect(on.onFilter).not.toHaveBeenCalled()
  })

  test("⇧⌘N is not named away from the installed App", async () => {
    await openBox(spies())
    expect(options()[0]?.textContent).toContain("New task…")
    expect(options()[0]?.textContent).not.toContain("⇧⌘N")
  })

  test("a word a Settings section holds finds it under its own heading", async () => {
    const on = spies()
    await openBox(on)
    rtl.fireEvent.change(input(), { target: { value: "limits" } })
    await rtl.waitFor(() => expect(options()).toHaveLength(1))
    expect(body().getByText("In Settings")).toBeDefined()
    rtl.fireEvent.keyDown(input(), { key: "Enter" })
    expect(on.go).toHaveBeenCalledWith({ view: "settings", tab: "usage" })
  })

  test("New task… asks for the project in the sheet; on a task it starts in that project", async () => {
    const on = spies()
    await openBox(on)
    rtl.fireEvent.click(optionNamed(/New task…/))
    expect(on.onNewTask).toHaveBeenCalledWith("")
    await closed()
    const inTask = spies()
    rtl.cleanup()
    await openBox(inTask, { route: onTask })
    rtl.fireEvent.click(optionNamed(/New task in pilot-shell/))
    expect(inTask.onNewTask).toHaveBeenCalledWith("p")
  })

  test("local actions omit Team and hand theme changes to the App", async () => {
    const on = spies()
    await openBox(on)
    rtl.fireEvent.change(input(), { target: { value: "›" } })
    expect(document.querySelector('[role="option"][data-id="team"]')).toBeNull()
    rtl.fireEvent.change(input(), { target: { value: "› dark" } })
    rtl.fireEvent.click(optionNamed(/Dark theme/))
    expect(on.onToggleTheme).toHaveBeenCalledTimes(1)
  })

  test("Show only what needs you filters the list and goes Home", async () => {
    const on = spies()
    await openBox(on)
    rtl.fireEvent.change(input(), { target: { value: "needs you" } })
    rtl.fireEvent.click(optionNamed(/Show only what needs you/))
    expect(on.onFilter).toHaveBeenCalledWith({ need: "you" })
    expect(on.go).toHaveBeenCalledWith({ view: "home" })
  })
})

describe("the open task's files", () => {
  test("are read only when asked for, then listed and opened", async () => {
    const on = spies()
    await openBox(on, { route: onTask })
    expect(on.loadFiles).not.toHaveBeenCalled()
    rtl.fireEvent.change(input(), { target: { value: "/" } })
    await rtl.waitFor(() => expect(options().map((o) => o.textContent)).toHaveLength(2))
    expect(on.loadFiles).toHaveBeenCalledWith("p~a")
    expect(input().placeholder).toBe("Find a file in this task")
    expect(options().every((o) => !o.textContent?.includes("Settings"))).toBe(true)
    rtl.fireEvent.change(input(), { target: { value: "/prorat" } })
    await rtl.waitFor(() => expect(options()).toHaveLength(1))
    const workspace = mock((_file: string | null, _slice: number | null) => {})
    rtl.renderHook(() => {
      const opened = useOpenedCode("p~a")
      useEffect(() => {
        if (opened !== null) workspace(opened.file, opened.slice)
      }, [opened])
    })
    rtl.fireEvent.keyDown(input(), { key: "Enter" })
    // A changed file opens the Review workspace at that file; the page does not move.
    expect(workspace).toHaveBeenCalledWith("services/invoicing/src/proration.ts", null)
    expect(on.go).not.toHaveBeenCalled()
    expect(on.loadFiles).toHaveBeenCalledTimes(1)
  })

  test("a new loader function on a render does not start a second read while one is pending", async () => {
    const read = mock((_id: string) => new Promise<never[]>(() => {}))
    const draw = (loadFiles: (id: string) => Promise<never[]>) => (
      <TooltipProvider>
        <CommandBox
          open
          start="/"
          route={onTask}
          onOpenChange={() => {}}
          tasks={tasks}
          projects={projects}
          onSearch={async () => []}
          go={() => {}}
          filter={{ need: "", agent: "", project: "" }}
          onFilter={() => {}}
          loadFiles={loadFiles as never}
        />
      </TooltipProvider>
    )
    const view = rtl.render(draw((id) => read(id)))
    await rtl.waitFor(() => expect(read).toHaveBeenCalledTimes(1))
    view.rerender(draw((id) => read(id)))
    view.rerender(draw((id) => read(id)))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(read).toHaveBeenCalledTimes(1)
  })

  test("two typed letters also look among the files", async () => {
    await openBox(spies(), { route: onTask })
    rtl.fireEvent.change(input(), { target: { value: "plan" } })
    await rtl.waitFor(() =>
      expect(options().some((o) => o.textContent?.includes("01-plan.md"))).toBe(true),
    )
  })

  test("Go to file turns the box into the file finder, and ⌘P does the same", async () => {
    const on = spies()
    await openBox(on, { route: onTask })
    rtl.fireEvent.click(optionNamed(/Go to file in this task…/))
    expect(input().value).toBe("/")
    expect(input()).toBeDefined()
    rtl.fireEvent.change(input(), { target: { value: "" } })
    rtl.fireEvent.keyDown(input(), { key: "p", metaKey: true })
    expect(input().value).toBe("/")
  })

  test("away from a task `/` is just text and nothing is read", async () => {
    const on = spies()
    await openBox(on)
    rtl.fireEvent.change(input(), { target: { value: "/pro" } })
    expect(on.loadFiles).not.toHaveBeenCalled()
    expect(input().placeholder).toBe("Search tasks, projects and actions")
  })
})

test("no results offers a reset and returns to keyboard navigation", async () => {
  await openBox(spies())
  rtl.fireEvent.change(input(), { target: { value: "nonexistentprojectxyz" } })
  expect(body().queryAllByRole("option")).toHaveLength(0)
  expect(body().getByTestId("command-foot").textContent).not.toContain("Move")
  rtl.fireEvent.click(body().getByRole("button", { name: "Clear search" }))
  expect(input().value).toBe("")
  expect(document.activeElement).toBe(input())
  expect(options().length).toBeGreaterThan(0)
  expect(body().getByTestId("command-foot").textContent).toContain("Move")
})
