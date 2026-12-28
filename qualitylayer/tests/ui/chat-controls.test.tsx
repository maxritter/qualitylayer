import { afterAll, afterEach, expect, test } from "bun:test"
import type { Api } from "../../src/ui/api.ts"
import type { RunAdapter, RunWindow } from "../../src/ui/run-context.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { ChatPage } = await import("../../src/ui/chat/ChatPage.tsx")
const { RunProvider, useRuns } = await import("../../src/ui/run-context.tsx")
const { TerminalLayoutProvider } = await import("../../src/ui/agent-window/layout.tsx")
// The full task bar (Archive and Delete beside the tools) is drawn from 1200 px; narrower, they wait in More.
const NARROW = window.innerWidth
Object.defineProperty(window, "innerWidth", { configurable: true, value: 1400, writable: true })
afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
  sessionStorage.clear()
})
afterAll(() => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: NARROW, writable: true })
  unmountDom(rtl)
})

function fixture(
  options: {
    archived?: boolean
    canStop?: boolean
    failStop?: boolean
    onCopy?(text: string, note: string): void
    plainTerminal?: { live: boolean; open(): void }
    plainTerminalShown?: boolean
  } = {},
) {
  const task = detail({
    type: "chat",
    stage: "chat",
    archived: options.archived ?? false,
    session: {
      agent: "claude-code",
      phase: "planning",
      state: "busy",
      heartbeat: 1,
      since: 1,
      checkout: "/tmp/owned-chat",
    },
  })
  let current: RunWindow = {
    id: "owned-chat-run",
    agent: "codex",
    cwd: "/tmp/owned-chat",
    purpose: { kind: "task", task: task.id },
    generation: 1,
    status: "running",
    startPhase: "ready",
    firstPromptAt: "2026-10-28T08:00:00Z",
    startedAt: "2026-10-28T08:00:00Z",
    updatedAt: "2026-10-28T08:00:00Z",
    idempotencyKey: "fixture-chat",
    title: task.title,
    nativeSession: "owned-native-chat",
    resumeLine: "codex resume owned-native-chat",
    canConfigure: true,
    canResume: true,
    acceptedStopSequence: 1,
    viewer: {
      type: "viewer-state",
      generation: 1,
      controller: !options.archived,
      canType: !options.archived,
      canStop: options.canStop ?? true,
      canResize: true,
      canTakeControl: true,
    },
  }
  const controls: string[] = [],
    archives: boolean[] = [],
    reads: string[] = []
  const adapter: RunAdapter = {
    list: async () => [current],
    start: async () => current,
    control: async (id, request) => {
      expect(id).toBe(current.id)
      expect(request.generation).toBe(current.generation)
      controls.push(request.action)
      if (request.action === "stop") {
        if (options.failStop) throw new Error("Owned process cleanup is not complete")
        current = { ...current, status: "stopped" }
      }
      return current
    },
    conversation: async () => ({
      agent: "codex",
      source: "transcript",
      events: [],
      cursor: "1",
      truncated: false,
      question: null,
      checklist: null,
    }),
    attach: () => ({
      mount: async () => {},
      write: () => {},
      onInput: () => () => {},
      sendInput: () => true,
      resize: () => {},
      focus: () => {},
      dispose: () => {},
      setTheme: () => {},
    }),
  }
  const api = {
    config: async () => null,
    subagents: async () => [],
    archive: async (_id: string, archived: boolean) => {
      archives.push(archived)
    },
    openFile: async () => {},
    walkthrough: async (id: string) => {
      reads.push(id)
      throw new Error("Fixture change read failed")
    },
  } as unknown as Api
  function Refresh() {
    const runs = useRuns()
    return (
      <button type="button" onClick={() => void runs.refresh()}>
        Refresh fixture
      </button>
    )
  }
  const geometry = (node: HTMLDivElement | null) => {
    const body = node?.querySelector<HTMLElement>(".q-chat-body")
    if (body)
      body.getBoundingClientRect = () => ({
        x: 0,
        y: 60,
        left: 0,
        top: 60,
        width: 1200,
        height: 700,
        right: 1200,
        bottom: 760,
        toJSON: () => ({}),
      })
  }
  rtl.render(
    <RunProvider adapter={adapter}>
      <TerminalLayoutProvider>
        <div ref={geometry}>
          <ChatPage
            task={task}
            api={api}
            reload={() => {}}
            onCopy={options.onCopy ?? (() => {})}
            plainTerminal={options.plainTerminal}
            plainTerminalShown={options.plainTerminalShown}
          />
          <Refresh />
        </div>
      </TerminalLayoutProvider>
    </RunProvider>,
  )
  return {
    task,
    controls,
    archives,
    reads,
    finishTurn() {
      current = { ...current, acceptedStopSequence: 2 }
    },
  }
}

/** The agent chip is the session's menu: open it and look inside. */
async function chipMenu() {
  rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: /^Agent status · Codex/ }))
  return rtl.within(await rtl.screen.findByRole("menu"))
}
const closeMenu = () =>
  rtl.fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })

test("the Chat's first row: its name, Convert to task, the menu and the agent; the view switch stands in the second", async () => {
  fixture()
  const rows = await rtl.screen.findByTestId("chat-header")
  await rtl.screen.findByRole("button", { name: /^Agent status · Codex/ })
  const [head, pages] = [rows.querySelector("header"), rtl.screen.getByTestId("chat-tabs")]
  if (head === null) throw new Error("no first row")
  // What the chip's menu holds has no button of its own.
  for (const name of [/^Interrupt/, "Stop session", "Agent controls", "Start the workflow", "Cost"])
    expect(rtl.within(rows).queryByRole("button", { name })).toBeNull()
  const names = [...head.querySelectorAll("h1, button")].map(
    (node) => node.getAttribute("aria-label") ?? node.textContent,
  )
  const at = (start: string) => names.findIndex((name) => name?.startsWith(start))
  expect(head.querySelectorAll("h1")).toHaveLength(1)
  expect(at("Convert to task")).toBeGreaterThan(
    names.indexOf(head.querySelector("h1")?.textContent ?? ""),
  )
  expect(at("More")).toBeGreaterThan(at("Convert to task"))
  expect(at("Agent status")).toBe(names.length - 1)
  const convert = rtl.within(head).getByRole("button", { name: "Convert to task" })
  expect((convert as HTMLButtonElement).disabled).toBe(false)
  expect(rtl.within(pages).getByRole("button", { name: "Chat" }).getAttribute("aria-current")).toBe(
    "page",
  )
  expect(rtl.within(pages).getByRole("radio", { name: "Conversation" })).toBeTruthy()
})

test("the Chat's session menu opens the existing project plain terminal", async () => {
  let opened = 0
  fixture({
    plainTerminal: {
      live: false,
      open: () => {
        opened++
      },
    },
  })
  const menu = await chipMenu()
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: "Open a plain terminal" }))
  expect(opened).toBe(1)
})

test("the Chat menu does not offer to open the shell that is already showing", async () => {
  fixture({ plainTerminal: { live: true, open: () => {} }, plainTerminalShown: true })
  rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: /^Agent status/ }))
  const menu = await rtl.screen.findByRole("menu")
  expect(rtl.within(menu).queryByRole("menuitem", { name: /plain terminal/ })).toBeNull()
})

test("Convert to task waits for a restored Chat", async () => {
  fixture({ archived: true })
  const convert = await rtl.screen.findByRole("button", { name: "Convert to task" })
  expect((convert as HTMLButtonElement).disabled).toBe(true)
})

test("Chat reuses task actions without sharing and opens only its own code", async () => {
  const f = fixture()
  await rtl.screen.findByRole("button", { name: /^Agent status · Codex/ })
  expect(rtl.screen.queryByRole("button", { name: "Share" })).toBeNull()
  // Nothing says that files changed, so there is no Code tab; what opens the code reads this Chat's own.
  expect(rtl.screen.queryByTestId("code-tab")).toBeNull()
  await rtl.waitFor(() => expect(f.reads).toEqual([f.task.id]))
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "More" }))
  await rtl.screen.findByRole("menu")
  expect(rtl.screen.getByRole("menuitem", { name: /^What it cost/ })).toBeTruthy()
  expect(rtl.screen.getByRole("menuitem", { name: "Delete…" })).toBeTruthy()
})

test("the agent chip's menu holds Interrupt with its Esc key, Stop session with its words, and the session rows", async () => {
  fixture()
  const menu = await chipMenu()
  // The first row names the agent and its state, with the session's model, effort and permission under it.
  const facts = menu.getByLabelText("Session")
  expect(facts.querySelector("b")?.textContent).toBe("Codex · Quiet")
  expect(facts.querySelector("small")?.textContent).toMatch(/ · \S/)
  const interrupt = menu.getByRole("menuitem", { name: /^Interrupt/ })
  expect(interrupt.textContent).toContain("Esc")
  expect(menu.getByRole("menuitem", { name: /^Stop session/ }).textContent).toContain(
    "Ends Codex; the Chat stays",
  )
  for (const name of [/^Model & effort/, /^Appearance/, /^Session information/])
    expect(menu.getByRole("menuitem", { name })).toBeTruthy()
  expect(menu.getByRole("menuitem", { name: /^Move to my own agent/ })).toBeTruthy()
  expect(menu.getByRole("menuitem", { name: /^Copy resume command/ })).toBeTruthy()
  // A running session offers Stop, not Resume.
  expect(menu.queryByRole("menuitem", { name: /^Continue/ })).toBeNull()
})

test("the chip's session rows open this window's own panels and actions", async () => {
  const copied: string[] = []
  const f = fixture({ onCopy: (text) => copied.push(text) })
  const menu = await chipMenu()
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: /^Copy resume command/ }))
  expect(copied).toEqual(["codex resume owned-native-chat"])
  const next = await chipMenu()
  rtl.fireEvent.click(next.getByRole("menuitem", { name: /^Move to my own agent/ }))
  await rtl.waitFor(() => expect(f.controls).toEqual(["move"]))
})

test("a stopped session offers Resume in the chip's menu and no Stop", async () => {
  const f = fixture()
  const menu = await chipMenu()
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: /^Stop session/ }))
  await rtl.waitFor(() => expect(f.controls).toEqual(["stop"]))
  const stopped = await chipMenu()
  expect(stopped.queryByRole("menuitem", { name: /^Stop session/ })).toBeNull()
  expect(stopped.queryByRole("menuitem", { name: /^Interrupt/ })).toBeNull()
  expect(stopped.getByRole("menuitem", { name: /^Continue session/ })).toBeTruthy()
})

test("an interrupt stays requested until an observed accepted turn boundary", async () => {
  const f = fixture()
  const menu = await chipMenu()
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: /^Interrupt/ }))
  await rtl.screen.findByRole("button", { name: /^Agent status · Codex · Interrupting…/ })
  expect(f.controls).toEqual(["interrupt"])
  const again = await chipMenu()
  expect(again.getByText("Interrupt requested…")).toBeTruthy()
  expect(again.queryByRole("menuitem", { name: /^Interrupt$/ })).toBeNull()
  expect(again.getByRole("menuitem", { name: /^Stop session/ })).toBeTruthy()
  closeMenu()
  f.finishTurn()
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Refresh fixture" }))
  await rtl.waitFor(() =>
    expect(
      rtl.screen.queryByRole("button", { name: /^Agent status · Codex · Interrupting…/ }),
    ).toBeNull(),
  )
})

test("archiving an active Chat waits for its confirmed owned stop", async () => {
  const f = fixture()
  await rtl.screen.findByRole("button", { name: /^Agent status · Codex/ })
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "More" }))
  rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: "Archive" }))
  await rtl.screen.findByRole("dialog", { name: "Stop and archive?" })
  expect(f.archives).toEqual([])
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "Stop and archive" }))
  await rtl.waitFor(() => expect(f.archives).toEqual([true]))
  expect(f.controls).toEqual(["stop"])
})

test("a failed stop preserves the live Chat and its archive confirmation", async () => {
  const f = fixture({ failStop: true })
  await rtl.screen.findByRole("button", { name: /^Agent status · Codex/ })
  rtl.fireEvent.click(rtl.screen.getByRole("button", { name: "More" }))
  rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: "Archive" }))
  rtl.fireEvent.click(await rtl.screen.findByRole("button", { name: "Stop and archive" }))
  await rtl.screen.findByText("The session has not stopped. This task is not archived.")
  expect(f.archives).toEqual([])
  expect(
    rtl.screen.getByRole("button", { name: /^Agent status · Codex/, hidden: true }),
  ).toBeTruthy()
})

test("Stop session in the chip's menu ends the session and leaves the Chat", async () => {
  const f = fixture()
  const menu = await chipMenu()
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: /^Stop session/ }))
  await rtl.waitFor(() => expect(f.controls).toEqual(["stop"]))
  await rtl.screen.findByRole("button", { name: /^Agent status · Codex · Stopped/ })
  expect(f.archives).toEqual([])
})

test("an archived current owned Chat can be stopped without granting message input", async () => {
  const f = fixture({ archived: true })
  const menu = await chipMenu()
  expect(rtl.screen.queryByRole("textbox", { name: "Message Codex" })).toBeNull()
  expect(rtl.screen.queryByTestId("history-strip")).toBeNull()
  rtl.fireEvent.click(menu.getByRole("menuitem", { name: /^Stop session/ }))
  await rtl.waitFor(() => expect(f.controls).toEqual(["stop"]))
  expect(f.archives).toEqual([])
})

test("a mounted viewer without stop authority receives no Chat Stop control", async () => {
  fixture({ canStop: false })
  await rtl.screen.findByRole("textbox", { name: "Message Codex" })
  const menu = await chipMenu()
  expect(menu.queryByRole("menuitem", { name: /^Stop session/ })).toBeNull()
  expect(menu.getByRole("menuitem", { name: /^Interrupt/ })).toBeTruthy()
})
