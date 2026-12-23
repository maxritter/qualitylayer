// Settings › Sessions: the agents running now with their memory and Stop idle, then the rules for
// them. Stop idle is off with nothing idle, and every block says what it is waiting for or why it
// has nothing.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { SessionRow, SessionsView, StopOutcome } from "../../src/core/run/sessions-view.ts"
import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
import { createDemoSessions } from "../../src/ui/demo/sessions.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { chooseOption } from "../helpers/select.ts"

const rtl: Rtl = await mountDom()
const { SessionsTab } = await import("../../src/ui/settings/Sessions.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const settle = () => rtl.act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

type Loaders = {
  agentSessions?: () => Promise<SessionsView>
  stopIdle?: () => Promise<StopOutcome[]>
  config?: typeof DEFAULT_CONFIG
  onChange?: (patch: unknown) => void
  onOpen?: (row: SessionRow) => void
}

function show({ agentSessions, stopIdle, config, onChange, onOpen }: Loaders = {}) {
  return rtl.render(
    <SessionsTab
      config={config ?? DEFAULT_CONFIG}
      onChange={onChange ?? (() => {})}
      api={agentSessions || stopIdle ? { agentSessions, stopIdle } : undefined}
      onOpen={onOpen}
    />,
  )
}

const demo = () => {
  const sessions = createDemoSessions(() => Date.now())
  return {
    sessions,
    agentSessions: async () => sessions.view(),
    stopIdle: async () => sessions.stopIdle(),
  }
}

const stopIdleButton = (view: ReturnType<typeof show>) =>
  view.getByRole("button", { name: /Stop (\d+ )?idle|Stopping…/ }) as HTMLButtonElement

describe("Running now", () => {
  test("each session shows its agent, task, project, last turn, state and memory", async () => {
    const view = show(demo())
    await settle()
    const rows = view.getAllByTestId("session-row")
    expect(rows).toHaveLength(4)
    expect(rows.map((row) => row.querySelector("b")?.textContent)).toEqual([
      "Usage-based billing",
      "Move jobs to the new queue",
      "Deliver webhooks reliably",
      "Rotate API keys without downtime",
    ])
    const first = rows[1] as HTMLElement
    expect(first.textContent).toContain("tools/cli")
    expect(first.textContent).toContain("last turn")
    expect(first.querySelector(".q-se-state")?.textContent).toBe("Implement 4/9")
    expect(first.querySelector(".q-se-mb")?.textContent).toBe("402 MB")
    expect(first.querySelector("[data-agent-mark]")?.getAttribute("data-agent-mark")).toBe("codex")
    const idle = rows.find((row) => row.getAttribute("data-idle") === "true") as HTMLElement
    expect(idle.textContent).toContain("Rotate API keys without downtime")
    expect(idle.textContent).toContain("last turn 5 h ago")
    expect(idle.querySelector(".q-se-state")?.textContent).toBe("Verify")
  })

  test("the header says how many run and how much memory they hold", async () => {
    const view = show(demo())
    await settle()
    expect(view.getByTestId("sessions-summary").textContent).toBe("4 running · 1.4 GB")
  })

  test("a session whose processes were not found shows a dash, and the total leaves memory out when none is known", async () => {
    const live = createDemoSessions().view()
    const unknown: SessionsView = {
      sessions: live.sessions.map((row) => ({ ...row, memoryBytes: null })),
      totalBytes: 0,
      idleCount: 1,
    }
    const view = show({ agentSessions: async () => unknown })
    await settle()
    expect(
      view
        .getAllByTestId("session-row")
        .every((row) => row.querySelector(".q-se-mb")?.textContent === "—"),
    ).toBe(true)
    expect(view.getByTestId("sessions-summary").textContent).toBe("4 running")
  })

  test("a session that has not finished a turn says so; one that waits for you is marked as yours", async () => {
    const live = createDemoSessions().view()
    const [first, second] = live.sessions as [(typeof live.sessions)[0], (typeof live.sessions)[0]]
    const view = show({
      agentSessions: async () => ({
        sessions: [
          { ...first, lastTurnAt: null },
          { ...second, state: "needs-you", words: "Waits for you", idle: false },
        ],
        totalBytes: 0,
        idleCount: 0,
      }),
    })
    await settle()
    const [fresh, yours] = view.getAllByTestId("session-row") as HTMLElement[]
    expect(fresh?.textContent).toContain("last turn no turn yet")
    expect(yours?.getAttribute("data-state")).toBe("needs-you")
    expect(yours?.querySelector(".q-m-you")).not.toBeNull()
  })
})

describe("Stop idle", () => {
  test("it is enabled with an idle session, stops it and says its conversation is kept", async () => {
    const { agentSessions, stopIdle } = demo()
    const stopping = mock(stopIdle)
    const view = show({ agentSessions, stopIdle: stopping })
    await settle()
    expect(stopIdleButton(view).disabled).toBe(false)
    rtl.fireEvent.click(stopIdleButton(view))
    await settle()
    expect(stopping).toHaveBeenCalledTimes(1)
    expect(view.getByTestId("stop-result").textContent).toBe(
      "Stopped 1 idle agent. Its conversation is kept.",
    )
    // The stopped session stays in the list, dimmed, to be opened; the count is of those running.
    const rows = view.getAllByTestId("session-row")
    expect(rows).toHaveLength(4)
    expect(rows.map((row) => row.getAttribute("data-state"))).toEqual([
      "working",
      "working",
      "needs-you",
      "stopped",
    ])
    const gone = rows[3] as HTMLElement
    expect(gone.querySelector(".q-se-state")?.textContent).toBe("Stopped")
    expect(rtl.within(gone).getByRole("button", { name: "Open" })).toBeTruthy()
    expect(view.getByTestId("sessions-summary").textContent).toBe("3 running · 986 MB")
    expect(stopIdleButton(view).disabled).toBe(true)
  })

  test("several stopped at once say their conversations are kept", async () => {
    const stopIdle = mock(async () => [
      { run: "demo-run-1", generation: 1, stopped: true },
      { run: "demo-run-2", generation: 1, stopped: true },
    ])
    const view = show({
      agentSessions: async () => ({
        sessions: createDemoSessions()
          .view()
          .sessions.map((row) => ({ ...row, idle: true, state: "idle" as const })),
        totalBytes: 0,
        idleCount: 4,
      }),
      stopIdle,
    })
    await settle()
    // More than one process would end: the counted button asks first.
    expect(stopIdleButton(view).textContent).toBe("Stop 4 idle")
    rtl.fireEvent.click(stopIdleButton(view))
    await settle()
    expect(stopIdle).not.toHaveBeenCalled()
    const ask = rtl.within(document.body).getByRole("dialog", { name: "Stop 4 idle agents?" })
    expect(ask.textContent).toContain("Their conversations are kept. Continue resumes them.")
    rtl.fireEvent.click(rtl.within(ask).getByRole("button", { name: "Cancel" }))
    await settle()
    expect(stopIdle).not.toHaveBeenCalled()
    rtl.fireEvent.click(stopIdleButton(view))
    await settle()
    rtl.fireEvent.click(
      rtl
        .within(rtl.within(document.body).getByRole("dialog", { name: "Stop 4 idle agents?" }))
        .getByRole("button", { name: "Stop 4" }),
    )
    await settle()
    expect(stopIdle).toHaveBeenCalledTimes(1)
    expect(view.getByTestId("stop-result").textContent).toBe(
      "Stopped 2 idle agents. Their conversations are kept.",
    )
  })

  test("it is disabled when no session is idle, and says why", async () => {
    const { sessions, agentSessions, stopIdle } = demo()
    sessions.stopIdle()
    const view = show({ agentSessions, stopIdle })
    await settle()
    const button = stopIdleButton(view)
    expect(button.disabled).toBe(true)
    expect(button.title).toBe("No idle agent can be stopped now")
    expect(button.textContent).toBe("Stop idle")
    rtl.fireEvent.click(button)
    await settle()
    expect(view.queryByTestId("stop-result")).toBeNull()
  })

  test("it is disabled with nothing running, and the list says so", async () => {
    const view = show({
      agentSessions: async () => ({ sessions: [], totalBytes: 0, idleCount: 0 }),
      stopIdle: async () => [],
    })
    await settle()
    expect(stopIdleButton(view).disabled).toBe(true)
    expect(view.getByText("No agent is running.")).toBeTruthy()
    expect(view.getByTestId("sessions-summary").textContent).toBe("0 running")
  })

  test("a session that cannot be stopped is reported with its reason", async () => {
    const { agentSessions } = demo()
    const view = show({
      agentSessions,
      stopIdle: async () => [
        {
          run: "demo-run-2",
          generation: 1,
          stopped: false,
          reason: "It changed before it was stopped",
        },
      ],
    })
    await settle()
    rtl.fireEvent.click(stopIdleButton(view))
    await settle()
    expect(view.getByTestId("stop-result").textContent).toBe(
      "1 could not be stopped: it changed before it was stopped.",
    )
  })

  test("a browser the App did not open is told it may not stop agents, and only then", async () => {
    const { agentSessions } = demo()
    const view = show({
      agentSessions,
      stopIdle: async () => {
        throw Object.assign(new Error("Only the App and browsers it opened may stop agents."), {
          status: 403,
        })
      },
    })
    await settle()
    rtl.fireEvent.click(stopIdleButton(view))
    await settle()
    expect(view.getByTestId("stop-result").textContent).toBe(
      "Only the App and browsers it opened may stop agents.",
    )
    expect(stopIdleButton(view).disabled).toBe(false)
  })

  test("any other failure says what went wrong and to try again, without the authority line", async () => {
    const { agentSessions } = demo()
    const view = show({
      agentSessions,
      stopIdle: async () => {
        throw Object.assign(new Error("The host did not answer."), { status: 500 })
      },
    })
    await settle()
    rtl.fireEvent.click(stopIdleButton(view))
    await settle()
    expect(view.getByTestId("stop-result").textContent).toBe(
      "Could not stop it: the host did not answer. Try again.",
    )
  })

  test("a failure with several idle agents asked says it could not stop them", async () => {
    const live = createDemoSessions().view()
    const view = show({
      agentSessions: async () => ({
        sessions: live.sessions.map((row) => ({ ...row, idle: true, state: "idle" as const })),
        totalBytes: 0,
        idleCount: 3,
      }),
      stopIdle: async () => {
        throw Object.assign(new Error("The host did not answer."), { status: 500 })
      },
    })
    await settle()
    rtl.fireEvent.click(stopIdleButton(view))
    await settle()
    rtl.fireEvent.click(
      rtl.within(rtl.within(document.body).getByRole("dialog")).getByRole("button", {
        name: "Stop 3",
      }),
    )
    await settle()
    expect(view.getByTestId("stop-result").textContent).toBe(
      "Could not stop them: the host did not answer. Try again.",
    )
  })

  test("a stopped session that runs again in the next reading is a live row, not a stopped one", async () => {
    const first = createDemoSessions().view()
    const idle = first.sessions.find((row) => row.idle) as SessionRow
    let reads = 0
    const view = show({
      agentSessions: async () => {
        reads++
        // The first reading has it idle; the one after the stop has it working again.
        return reads === 1
          ? first
          : {
              sessions: [{ ...idle, idle: false, state: "working" as const, words: "Working" }],
              totalBytes: 0,
              idleCount: 0,
            }
      },
      stopIdle: async () => [{ run: idle.run, generation: 1, stopped: true }],
    })
    await settle()
    rtl.fireEvent.click(stopIdleButton(view))
    await settle()
    const rows = view.getAllByTestId("session-row")
    expect(rows).toHaveLength(1)
    expect(rows[0]?.getAttribute("data-state")).toBe("working")
    expect(view.queryByRole("button", { name: "Open" })).toBeNull()
  })

  test("without a way to stop, nothing is offered to stop", async () => {
    const view = show({ agentSessions: demo().agentSessions })
    await settle()
    expect(stopIdleButton(view).disabled).toBe(true)
  })
})

describe("opening a session", () => {
  test("a row opens its task or its agent window", async () => {
    const onOpen = mock((_row: SessionRow) => {})
    const view = show({ ...demo(), onOpen })
    await settle()
    const first = view.getAllByTestId("session-row")[0] as HTMLElement
    rtl.fireEvent.click(rtl.within(first).getByRole("button", { name: "Usage-based billing" }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen.mock.calls[0]?.[0]).toMatchObject({
      task: "Usage-based billing",
      taskId: DEMO_TASK_ID,
    })
  })

  test("without a way to open, the task is plain text", async () => {
    const view = show(demo())
    await settle()
    expect(view.queryByRole("button", { name: "Usage-based billing" })).toBeNull()
    expect(view.getByText("Usage-based billing")).toBeTruthy()
  })

  test("a stopped row opens too, and stays after the list is read again", async () => {
    const onOpen = mock((_row: SessionRow) => {})
    const view = show({ ...demo(), onOpen })
    await settle()
    rtl.fireEvent.click(stopIdleButton(view))
    await settle()
    const gone = view.getAllByTestId("session-row")[3] as HTMLElement
    rtl.fireEvent.click(rtl.within(gone).getByRole("button", { name: "Open" }))
    expect(onOpen.mock.calls[0]?.[0]).toMatchObject({ task: "Rotate API keys without downtime" })
  })
})

describe("a session kept open", () => {
  test("a settled session that cannot be stopped says it is kept open, and why", async () => {
    const live = createDemoSessions().view()
    const row = live.sessions.find((one) => one.idle) as SessionRow
    const reason =
      "Its conversation record is not on this computer, so a stopped session could not be resumed."
    const view = show({
      agentSessions: async () => ({
        sessions: [{ ...row, idle: false, keptOpen: reason, words: "Idle · kept open" }],
        totalBytes: 0,
        idleCount: 0,
      }),
      stopIdle: async () => [],
    })
    await settle()
    const state = view.getByTestId("session-row").querySelector(".q-se-state") as HTMLElement
    expect(state.textContent).toBe("Idle · kept open")
    expect(state.title).toBe(reason)
    expect(stopIdleButton(view).disabled).toBe(true)
  })
})

describe("the states of the list", () => {
  test("while reading it says so, with no Stop idle yet", async () => {
    let release: (view: SessionsView) => void = () => {}
    const view = show({
      agentSessions: () => new Promise<SessionsView>((resolve) => (release = resolve)),
    })
    expect(view.getByText("Reading the running agents…")).toBeTruthy()
    expect(view.queryByRole("button", { name: "Stop idle" })).toBeNull()
    await rtl.act(async () => release(createDemoSessions().view()))
    expect(view.getAllByTestId("session-row")).toHaveLength(4)
  })

  test("an unreadable list says so and Try again reads it again", async () => {
    let attempts = 0
    const read = mock(async () => {
      attempts++
      if (attempts === 1) throw new Error("down")
      return createDemoSessions().view()
    })
    const view = show({ agentSessions: read })
    await settle()
    expect(view.getByText(/The running agents could not be read\./)).toBeTruthy()
    expect(view.queryByRole("button", { name: "Stop idle" })).toBeNull()
    rtl.fireEvent.click(view.getByRole("button", { name: "Try again" }))
    await settle()
    expect(view.getAllByTestId("session-row")).toHaveLength(4)
    expect(read).toHaveBeenCalledTimes(2)
  })

  test("with no way to read at all, it says the agents could not be read", async () => {
    const view = show()
    await settle()
    expect(view.getByText(/The running agents could not be read\./)).toBeTruthy()
  })
})

describe("Session rules", () => {
  test("idle stop, who can type and quitting, each with its icon and its choices", async () => {
    const view = show(demo())
    await settle()
    const rules = rtl.within(view.getByTestId("session-rules"))
    const idle = rules.getByRole("combobox", { name: /^Stop agents that sit idle/ })
    const typing = rules.getByRole("combobox", { name: /^Who can type in a session/ })
    const quit = rules.getByRole("combobox", { name: /^When you quit the App/ })
    expect(idle.textContent).toContain("After 8 hours")
    expect(typing.textContent).toContain("The App and its browsers")
    expect(quit.textContent).toContain("Agents keep running")
    const icons = view.getByTestId("session-rules").querySelectorAll(".q-sr-n > .q-sr-i svg")
    expect(icons).toHaveLength(3)
  })

  test("the idle rule says it never stops an agent with a helper open", async () => {
    const view = show(demo())
    await settle()
    expect(view.getByTestId("session-rules").textContent).toContain(
      "Never while a question, approval, turn or helper is open.",
    )
  })

  test("every rule has a hint of one or two lines, and the choices that differ in kind lead with an icon", async () => {
    const view = show(demo())
    await settle()
    const rules = view.getByTestId("session-rules")
    const hints = [...rules.querySelectorAll(".q-sr-d")].map((hint) => hint.textContent ?? "")
    expect(hints).toHaveLength(3)
    expect(hints.every((hint) => hint.split(" ").length <= 22)).toBe(true)
    expect(hints[2]).toBe("What happens to agents that are running.")
    // The pull request that needs the agent is in Git and editor now, not in this hint.
    expect(rules.textContent).not.toContain("pull request")
    for (const name of [/^Who can type in a session/, /^When you quit the App/]) {
      rtl.act(() => {
        rtl.fireEvent.keyDown(rtl.within(rules).getByRole("combobox", { name }), {
          key: "ArrowDown",
        })
      })
      await rtl.within(document.body).findByRole("listbox")
      const options = rtl.within(document.body).getAllByRole("option")
      expect(options).toHaveLength(2)
      for (const option of options) expect(option.querySelector("svg")).not.toBeNull()
      rtl.act(() => chooseOption(rtl, options[0] as HTMLElement))
    }
  })

  test("a working row says which slice of the build it is on; an idle or waiting one says its step", async () => {
    const view = show(demo())
    await settle()
    const states = view
      .getAllByTestId("session-row")
      .map((row) => row.querySelector(".q-se-state")?.textContent)
    expect(states).toEqual(["Implement 3/4", "Implement 4/9", "Plan", "Verify"])
  })

  test("each rule writes its own key", async () => {
    const onChange = mock((_patch: unknown) => {})
    const view = show({ ...demo(), onChange })
    await settle()
    const rules = rtl.within(view.getByTestId("session-rules"))
    const choose = async (label: RegExp, option: string) => {
      rtl.act(() =>
        rtl.fireEvent.keyDown(rules.getByRole("combobox", { name: label }), { key: "ArrowDown" }),
      )
      await rtl.within(document.body).findByRole("listbox")
      rtl.act(() =>
        chooseOption(
          rtl,
          rtl.within(document.body).getByRole("option", { name: new RegExp(`^${option}`) }),
        ),
      )
    }
    await choose(/^Stop agents that sit idle/, "Never")
    expect(onChange).toHaveBeenLastCalledWith({ sessions: { idleStop: "never" } })
    await choose(/^Stop agents that sit idle/, "After a day")
    expect(onChange).toHaveBeenLastCalledWith({ sessions: { idleStop: "24h" } })
    await choose(/^Who can type in a session/, "Also other paired browsers")
    expect(onChange).toHaveBeenLastCalledWith({ typeFrom: "anyPaired" })
    await choose(/^When you quit the App/, "Stop agents")
    expect(onChange).toHaveBeenLastCalledWith({ onQuit: "stop" })
  })

  test("the rules show the stored values", async () => {
    const config = {
      ...DEFAULT_CONFIG,
      sessions: { idleStop: "never" as const },
      typeFrom: "anyPaired" as const,
      onQuit: "stop" as const,
    }
    const view = show({ ...demo(), config })
    await settle()
    const rules = rtl.within(view.getByTestId("session-rules"))
    expect(
      rules.getByRole("combobox", { name: /^Stop agents that sit idle/ }).textContent,
    ).toContain("Never")
    expect(
      rules.getByRole("combobox", { name: /^Who can type in a session/ }).textContent,
    ).toContain("Also other paired browsers")
    expect(rules.getByRole("combobox", { name: /^When you quit the App/ }).textContent).toContain(
      "Stop agents",
    )
  })
})

describe("A long list", () => {
  test("pages at 10 and shows the pager only once there are more than 10", async () => {
    const [seed] = createDemoSessions().view().sessions
    if (seed === undefined) throw new Error("the demo has a session")
    const many = (count: number): SessionsView => ({
      sessions: Array.from({ length: count }, (_, i) => ({
        ...seed,
        run: `r${i}`,
        task: `Task ${i}`,
        idle: false,
      })),
      totalBytes: 0,
      idleCount: 0,
    })
    const ten = show({ agentSessions: async () => many(10) })
    await settle()
    expect(ten.getAllByTestId("session-row")).toHaveLength(10)
    expect(ten.queryByRole("navigation", { name: "Session pages" })).toBeNull()
    rtl.cleanup()
    const view = show({ agentSessions: async () => many(25) })
    await settle()
    expect(view.getAllByTestId("session-row")).toHaveLength(10)
    expect(view.getByText("1–10 of 25 sessions")).toBeTruthy()
    rtl.fireEvent.click(view.getByRole("button", { name: "Next session page" }))
    rtl.fireEvent.click(view.getByRole("button", { name: "Next session page" }))
    expect(view.getAllByTestId("session-row")).toHaveLength(5)
    expect(view.getByText("21–25 of 25 sessions")).toBeTruthy()
  })
})
