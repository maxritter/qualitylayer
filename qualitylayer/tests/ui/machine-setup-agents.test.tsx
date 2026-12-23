// Setup's agents and project rows on their own: an agent is ready only when its sign-in is known good
// (or the person picked it), Claude Code and Codex come first, a ready agent is never folded away, the
// raw health text stays off the row, and a typed project path is checked once, in plain words.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { AgentHealth } from "../../src/core/agents/health-types.ts"
import type { NativeAgent } from "../../src/core/agents/ids.ts"
import { agentSetupCapabilities } from "../../src/core/agents/setup.ts"
import type { ViewerState } from "../../src/core/run/protocol.ts"
import type { ProjectFolder } from "../../src/server/projects-folders.ts"
import type { RunAdapter, RunStart, RunWindow } from "../../src/ui/run-context.tsx"
import type { FoundProjects } from "../../src/ui/use-found-projects.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { MachineAgents } = await import("../../src/ui/machines/MachineAgents.tsx")
const { MachineProject } = await import("../../src/ui/machines/MachineProject.tsx")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

type Account = "in" | "out" | "unknown"
const health = (agent: NativeAgent, account: Account | "missing", plan?: string): AgentHealth =>
  account === "missing"
    ? {
        agent,
        status: "not-found",
        path: null,
        version: null,
        checkedAt: 1,
        detail: `${agent} was not found on PATH /usr/local/bin:/opt/raw`,
      }
    : {
        agent,
        status: "available",
        path: `/raw/bin/${agent}`,
        version: "1.0.0",
        checkedAt: 1,
        detail: "/raw/bin/version-output",
        accountCheck: {
          state: account === "in" ? "signed-in" : account === "out" ? "signed-out" : "unknown",
          ...(plan ? { plan } : {}),
          checkedAt: 1,
          source: "status",
        },
        account:
          account === "in"
            ? `Signed in · ${plan}`
            : account === "out"
              ? "Not signed in"
              : "Couldn't tell",
      }

const controller: ViewerState = {
  type: "viewer-state",
  generation: 1,
  controller: true,
  canType: true,
  canStop: true,
  canResize: true,
  canTakeControl: false,
}
const runFor = (request: RunStart, id: string): RunWindow => ({
  ...request,
  id,
  cwd: "/home",
  generation: 1,
  startPhase: "ready",
  status: "running",
  startedAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  title: "Agent setup",
  resumeLine: "Synthetic setup terminal",
  settings: { perm: "own", typeFrom: "keyPaired", onQuit: "keep", windowMode: "open" },
})

function harness(initial: AgentHealth[], listed: RunWindow[] = []) {
  let rows = initial
  let runs = listed
  let notify = () => {}
  const read = mock(async (_agent?: NativeAgent) => rows)
  const adapter: RunAdapter = {
    list: async () => runs,
    start: mock(async (request: RunStart) => {
      const run = runFor(request, `setup-${runs.length + 1}`)
      runs = [...runs, run]
      return run
    }),
    control: async () => undefined,
    support: () => ({ supported: true, canStart: true }),
    subscribe: (changed) => {
      notify = changed
      return () => {}
    },
    attach: (_run, options) => ({
      mount: async (root) => {
        root.textContent = "Native setup output"
        options.onViewer?.(controller)
      },
      focus: () => {},
      write: () => {},
      resize: () => {},
      setTheme: () => {},
      dispose: () => {},
      onInput: () => () => {},
    }),
  }
  const onReady = mock((_agent: NativeAgent | null) => {})
  const onReadiness = mock((_seen: { agent: NativeAgent | null; installed: boolean }) => {})
  const slot = document.createElement("div")
  document.body.append(slot)
  const view = rtl.render(
    <RunProvider adapter={adapter}>
      <MachineAgents
        state={{
          machine: "target",
          platform: "linux",
          agents: agentSetupCapabilities("linux", () => true),
        }}
        api={{ agentHealth: read, checkAgents: read, agentSignIns: read }}
        onReady={onReady}
        onReadiness={onReadiness}
        terminalRoot={slot}
      />
    </RunProvider>,
  )
  return {
    view,
    slot,
    adapter,
    onReady,
    onReadiness,
    set: (next: AgentHealth[]) => {
      rows = next
    },
    stopAll: () => {
      runs = runs.map((run) => ({ ...run, status: "stopped" as const }))
      rtl.act(notify)
    },
  }
}

const step = (view: ReturnType<typeof rtl.render>) => view.getByTestId("agents-step")
const row = (view: ReturnType<typeof rtl.render>, agent: NativeAgent) =>
  view.container.querySelector(`.q-machine-agent[data-agent="${agent}"]`) as HTMLElement

test("an agent whose sign-in can't be read, folded away, never makes the step tick or reaches New task", async () => {
  const h = harness([
    health("claude-code", "out"),
    health("codex", "out"),
    health("oh-my-pi", "unknown"),
  ])
  await rtl.waitFor(() => expect(row(h.view, "claude-code").textContent).toContain("Not signed in"))
  expect(step(h.view).querySelector(".n.you")).not.toBeNull()
  expect(step(h.view).textContent).not.toContain("ready")
  expect(h.onReady).not.toHaveBeenCalledWith("oh-my-pi")
  await rtl.waitFor(() => expect(h.onReady.mock.calls.at(-1)?.[0]).toBeNull())
  await rtl.waitFor(() =>
    expect(h.onReadiness.mock.calls.at(-1)?.[0]).toEqual({ agent: null, installed: true }),
  )
  // The visible rows are Claude Code and Codex, each with one action; the rest fold under one line.
  const visible = [...step(h.view).querySelectorAll(".q-machine-agent-list > .q-machine-agent")]
  expect(visible.map((el) => el.getAttribute("data-agent"))).toEqual(["claude-code", "codex"])
  expect(h.view.getByText("7 more agents")).toBeTruthy()
  expect(h.view.getByRole("button", { name: "Sign in to Claude Code" })).toBeTruthy()
  expect(h.view.getByRole("button", { name: "Sign in to Codex" })).toBeTruthy()
  // No raw health detail or path anywhere on the rows.
  expect(step(h.view).textContent).not.toContain("/raw/")
  expect(step(h.view).textContent).not.toContain("Details")
})

test("a signed-in agent ticks the step, names it, shows its plan and hands itself to New task", async () => {
  const h = harness([health("claude-code", "in", "Claude Max"), health("codex", "out")])
  await rtl.waitFor(() =>
    expect(h.view.getByTestId("agents-ready").textContent).toContain("Claude Code ready"),
  )
  expect(step(h.view).querySelector(".n.ok")).not.toBeNull()
  expect(row(h.view, "claude-code").textContent).toContain("Claude Max")
  expect(row(h.view, "claude-code").querySelector("button, a")).toBeNull()
  await rtl.waitFor(() => expect(h.onReady.mock.calls.at(-1)?.[0]).toBe("claude-code"))
})

test("Claude Code and Codex come before the others, and a ready agent elsewhere is shown, never folded", async () => {
  const both = harness([
    health("claude-code", "out"),
    health("codex", "in", "ChatGPT Pro"),
    health("cursor", "in", "Pro"),
  ])
  await rtl.waitFor(() => expect(both.onReady.mock.calls.at(-1)?.[0]).toBe("codex"))
  const shown = [...step(both.view).querySelectorAll(".q-machine-agent-list > .q-machine-agent")]
  expect(shown.map((el) => el.getAttribute("data-agent"))).toEqual([
    "claude-code",
    "codex",
    "cursor",
  ])
  expect(both.view.getByText("6 more agents")).toBeTruthy()
  rtl.cleanup()
  const none = harness([health("claude-code", "missing"), health("codex", "missing")])
  await rtl.waitFor(() =>
    expect(none.view.getByRole("button", { name: "Install Claude Code" })).toBeTruthy(),
  )
  await rtl.waitFor(() =>
    expect(none.onReadiness.mock.calls.at(-1)?.[0]).toEqual({ agent: null, installed: false }),
  )
  expect(row(none.view, "claude-code").textContent).toContain("Not installed")
  expect(row(none.view, "claude-code").textContent).not.toContain("PATH")
})

test("a signed-in agent New task can't start (Oh My Pi) never ticks the step or reaches New task", async () => {
  const h = harness([
    health("claude-code", "out"),
    health("codex", "out"),
    health("oh-my-pi", "in", "1 provider"),
  ])
  await rtl.waitFor(() => expect(row(h.view, "codex").textContent).toContain("Not signed in"))
  expect(step(h.view).querySelector(".n.you")).not.toBeNull()
  expect(h.view.queryByTestId("agents-ready")).toBeNull()
  expect(h.onReady).not.toHaveBeenCalledWith("oh-my-pi")
})

test("Sign in opens the terminal with what to do, the row waits, then updates and the terminal steps aside", async () => {
  const h = harness([health("claude-code", "out"), health("codex", "out")])
  rtl.fireEvent.click(await h.view.findByRole("button", { name: "Sign in to Claude Code" }))
  await rtl.waitFor(() => expect(h.slot.textContent).toContain("Native setup output"))
  expect(h.slot.textContent).toContain("Follow the steps here to sign in to Claude Code")
  expect(row(h.view, "claude-code").textContent).toContain("Waiting for sign-in")
  expect(row(h.view, "claude-code").textContent).toContain("Terminal")
  expect(step(h.view).querySelector(".n.ok")).toBeNull()
  h.set([health("claude-code", "in", "Claude Max"), health("codex", "out")])
  h.stopAll()
  await rtl.waitFor(() => expect(row(h.view, "claude-code").textContent).toContain("Claude Max"))
  await rtl.waitFor(() => expect(h.slot.textContent).toBe(""))
  expect(h.view.getByTestId("agents-ready").textContent).toContain("Claude Code ready")
  await rtl.waitFor(() => expect(h.onReady.mock.calls.at(-1)?.[0]).toBe("claude-code"))
})

test("an agent whose sign-in can't be read counts once the person signed in to it here", async () => {
  const signIn: RunStart = {
    agent: "other",
    purpose: {
      kind: "terminal",
      shell: true,
      context: { kind: "agent-setup", agent: "opencode", operation: "sign-in" },
    },
    idempotencyKey: "picked",
  }
  const h = harness(
    [health("claude-code", "out"), health("codex", "out"), health("opencode", "unknown")],
    [{ ...runFor(signIn, "picked"), status: "stopped" }],
  )
  await rtl.waitFor(() => expect(h.onReady.mock.calls.at(-1)?.[0]).toBe("opencode"))
  const shown = [...step(h.view).querySelectorAll(".q-machine-agent-list > .q-machine-agent")]
  expect(shown.map((el) => el.getAttribute("data-agent"))).toContain("opencode")
})

test("a cancelled sign-in is no pick: an agent whose sign-in can't be read stays not ready", async () => {
  const h = harness([
    health("claude-code", "out"),
    health("codex", "out"),
    health("opencode", "unknown"),
  ])
  rtl.fireEvent.click(await h.view.findByRole("button", { name: "Sign in to OpenCode" }))
  // Cancel stays disabled until the terminal reports its viewer; a click before that does nothing.
  const cancel = (await h.view.findByRole("button", {
    name: "Cancel sign-in",
  })) as HTMLButtonElement
  await rtl.waitFor(() => expect(cancel.disabled).toBe(false))
  rtl.fireEvent.click(cancel)
  h.stopAll()
  await rtl.waitFor(() => expect(h.slot.textContent).toContain("Ended"))
  await rtl.waitFor(() => expect(h.onReady.mock.calls.at(-1)?.[0]).toBeNull())
  expect(step(h.view).querySelector(".n.ok")).toBeNull()
  expect(h.view.queryByTestId("agents-ready")).toBeNull()
})

// ── The project path ───────────────────────────────────────────────────────────────────────────────

const found = (paths: string[] = []): FoundProjects => ({
  available: true,
  loaded: true,
  failed: false,
  projects: paths.map((path) => ({ path, sessions: 1, lastAt: 1, agents: [], recent: true })),
  chosen: new Set(),
  note: null,
  toggle: () => {},
  addFolder: async () => {},
  addChosen: async () => ({ added: 0, failed: [] }),
})
const folderApi = () =>
  mock(async (path?: string): Promise<ProjectFolder> => {
    if (path === undefined)
      return {
        path: "/home/sam",
        parent: "/home",
        directories: [],
        truncated: false,
        checkout: null,
        canInitialize: false,
      }
    if (path.startsWith("/srv/missing"))
      throw new Error(`ENOENT: no such file or directory, realpath '${path}'`)
    return {
      path,
      parent: "/srv",
      directories: [],
      truncated: false,
      checkout: path.endsWith("plain") ? null : path,
      canInitialize: false,
    }
  })

function project(machine: string | null, paths: string[] = []) {
  const look = folderApi()
  const changed = mock((_checkout: string) => {})
  function Holder() {
    const [value, setValue] = React.useState("")
    return (
      <MachineProject
        found={found(paths)}
        value={value}
        machine={machine}
        api={{ projectFolder: look }}
        onChange={(next) => {
          changed(next)
          setValue(next)
        }}
      />
    )
  }
  const view = rtl.render(<Holder />)
  return { view, look, changed }
}
const React = await import("react")

test("a typed path is checked when the person leaves the field, in plain words, with no raw error", async () => {
  const p = project("mac-mini")
  const field = p.view.getByLabelText("Project folder on mac-mini")
  rtl.fireEvent.change(field, { target: { value: "/srv/missing" } })
  // Typing alone neither reports a problem nor changes the footer.
  expect(p.view.queryByRole("alert")).toBeNull()
  expect(p.changed).not.toHaveBeenCalled()
  rtl.fireEvent.blur(field)
  expect((await p.view.findByRole("alert")).textContent).toBe("No folder at this path on mac-mini.")
  expect(p.view.container.textContent).not.toContain("ENOENT")
  expect(p.changed).not.toHaveBeenCalled()
  rtl.fireEvent.change(field, { target: { value: "/srv/plain" } })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  expect((await p.view.findByRole("alert")).textContent).toBe("This folder isn’t a Git repository.")
  rtl.fireEvent.change(field, { target: { value: "/srv/billing" } })
  rtl.fireEvent.blur(field)
  await rtl.waitFor(() => expect(p.changed).toHaveBeenCalledWith("/srv/billing"))
  expect(p.view.queryByRole("alert")).toBeNull()
  expect(p.view.getByTestId("machine-project").querySelector(".n.ok")).not.toBeNull()
  // Leaving the field again on the same checked path changes nothing.
  const calls = p.changed.mock.calls.length
  rtl.fireEvent.blur(field)
  expect(p.changed.mock.calls.length).toBe(calls)
})

test("a pause checks the path quietly; ~ is this computer's home; found repositories fill it in one click", async () => {
  const p = project(null, ["/home/sam/code/api", "/home/sam/code/web"])
  const field = p.view.getByLabelText("Project folder on this computer")
  rtl.fireEvent.change(field, { target: { value: "/srv/missing" } })
  await new Promise((resolve) => setTimeout(resolve, 800))
  expect(p.view.queryByRole("alert")).toBeNull()
  rtl.fireEvent.change(field, { target: { value: "~/code/api" } })
  await rtl.waitFor(() => expect(p.changed).toHaveBeenCalledWith("/home/sam/code/api"), {
    timeout: 2000,
  })
  expect(p.look).toHaveBeenCalledWith("/home/sam/code/api")
  rtl.fireEvent.blur(field)
  rtl.fireEvent.click(p.view.getByRole("button", { name: "~/code/web" }))
  await rtl.waitFor(() => expect(p.changed).toHaveBeenLastCalledWith("/home/sam/code/web"))
  expect((field as HTMLInputElement).value).toBe("/home/sam/code/web")
  expect(p.view.getByRole("button", { name: "~/code/web" }).getAttribute("aria-pressed")).toBe(
    "true",
  )
})

test("Choose… opens this computer's folder dialog and takes the repository it names", async () => {
  const pick = mock(async () => ({
    kind: "selected" as const,
    folder: {
      path: "/home/sam/code/infra",
      checkout: "/home/sam/code/infra",
      canInitialize: false,
    },
  }))
  const changed = mock((_checkout: string) => {})
  const view = rtl.render(
    <MachineProject
      found={found()}
      value=""
      machine={null}
      api={{ projectFolder: folderApi(), pickProjectFolder: pick }}
      onChange={changed}
    />,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Choose…" }))
  await rtl.waitFor(() => expect(changed).toHaveBeenCalledWith("/home/sam/code/infra"))
  rtl.cleanup()
  const none = rtl.render(
    <MachineProject found={found()} value="" machine={null} api={{}} onChange={changed} />,
  )
  expect(none.queryByRole("button", { name: "Choose…" })).toBeNull()
})
