import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { useState } from "react"
import { AGENT_NAMES, NATIVE_AGENTS, type NativeAgent } from "../../src/core/agents/ids.ts"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { SubagentModels } from "../../src/ui/api.ts"
import type { AgentLaunchValue } from "../../src/ui/run/AgentLaunchFields.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { chooseOption } from "../helpers/select.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { TaskAgentLaunch } = await import("../../src/ui/run/TaskAgentLaunch.tsx")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const coordinator: Record<NativeAgent, string> = {
  "claude-code": "fable",
  codex: "gpt-6-astra",
  pi: "openai-codex/gpt-6-astra",
  "oh-my-pi": "openai-codex/gpt-6-astra",
  opencode: "openai/gpt-6-astra",
  cursor: "gpt-5.6-sol-high",
  grok: "grok-4.7",
  antigravity: "claude-sonnet-4-6",
  copilot: "claude-opus-5.5",
}

test("a ready build keeps its approved launch choices in the main handoff", async () => {
  const adapter = createDemoRunAdapter()
  const start = mock(adapter.start)
  const buildOptions = mock(() => {})
  const view = rtl.render(
    <RunProvider adapter={{ ...adapter, start }}>
      <TaskAgentLaunch
        task={detail({ stage: "implement", action: "implement", implementStart: null })}
        config={DEFAULT_CONFIG}
        installed={[]}
        onChange={() => {}}
        onCopy={() => {}}
        onBuildOptions={buildOptions}
      />
    </RunProvider>,
  )
  expect(view.getByRole("heading", { name: "Ready to build" })).toBeTruthy()
  expect(view.queryByRole("button", { name: "Start here" })).toBeNull()
  expect(view.queryAllByRole("combobox")).toHaveLength(0)
  rtl.fireEvent.click(view.getByRole("button", { name: "Start the build" }))
  expect(buildOptions).toHaveBeenCalledTimes(1)
  expect(start).not.toHaveBeenCalled()
})

test("Ready to build is one card with the Plan's size, Start the build and Copy prompt", async () => {
  const copy = mock(() => {})
  const prompt = "Using QualityLayer, implement the approved plan for task t"
  const view = rtl.render(
    <RunProvider adapter={createDemoRunAdapter()}>
      <TaskAgentLaunch
        task={detail({
          stage: "implement",
          action: "implement",
          implementStart: {
            slices: 3,
            tasks: 7,
            flowLine: "",
            agents: [{ agent: "claude-code", name: "Claude Code", prompt, advice: "" }],
          },
        })}
        config={DEFAULT_CONFIG}
        installed={[]}
        onChange={() => {}}
        onCopy={copy}
        onBuildOptions={() => {}}
      />
    </RunProvider>,
  )
  const card = view.getByRole("region", { name: "Ready to build" })
  expect(card.textContent).toContain("Plan approved · 3 steps · 7 tasks")
  expect(view.getByRole("button", { name: "Start the build" })).toBeTruthy()
  rtl.fireEvent.click(view.getByRole("button", { name: "Copy prompt" }))
  // The build sentence is copied byte for byte.
  expect(copy).toHaveBeenCalledWith(prompt, "Copied the build prompt")
})

test.each([...NATIVE_AGENTS])(
  "%s continuation selects its configured coordinator, not its workers",
  async (agent) => {
    const adapter = createDemoRunAdapter()
    const start = mock(adapter.start)
    const config = {
      ...DEFAULT_CONFIG,
      implement: {
        defaults: {
          ...DEFAULT_CONFIG.implement.defaults,
          [agent]: {
            ...DEFAULT_CONFIG.implement.defaults[agent],
            orchestrator: coordinator[agent],
          },
        },
      },
    }
    const installed: SubagentModels[] = [
      {
        agent,
        label: agent,
        runnable: true,
        file: "",
        models: [],
        current: null,
        recommended: "",
        effort: null,
        efforts: [],
      },
    ]
    const view = rtl.render(
      <RunProvider
        adapter={{
          ...adapter,
          start,
          support: () => ({ supported: true, canStart: true, canConfigure: true }),
        }}
      >
        <TaskAgentLaunch
          task={detail({ stage: "implement", implementStart: null })}
          config={config}
          installed={installed}
          onChange={() => {}}
          onCopy={() => {}}
        />
      </RunProvider>,
    )
    const button = view.getByRole("button", { name: "Start here" })
    await rtl.waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    rtl.fireEvent.click(button)
    await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(start.mock.calls[0]?.[0]).toMatchObject({
      agent,
      settings: { model: coordinator[agent], effort: config.implement.defaults[agent].effort },
    })
  },
)

test.each([...NATIVE_AGENTS])(
  "a continuation switched to %s keeps that agent's build profile",
  async (agent) => {
    const adapter = createDemoRunAdapter()
    const start = mock(adapter.start)
    const config = structuredClone(DEFAULT_CONFIG)
    config.implement.defaults[agent].orchestrator = coordinator[agent]
    config.implement.defaults[agent].effort = "xhigh"
    const installed: SubagentModels[] = NATIVE_AGENTS.map((id) => ({
      agent: id,
      label: AGENT_NAMES[id],
      runnable: true,
      file: "",
      models: [],
      current: null,
      recommended: "",
      effort: null,
      efforts: [],
    }))
    function Launch() {
      const [value, setValue] = useState<AgentLaunchValue>()
      return (
        <TaskAgentLaunch
          task={detail({ stage: "implement", implementStart: null })}
          config={config}
          installed={installed}
          value={value}
          onChange={setValue}
          onCopy={() => {}}
        />
      )
    }
    const view = rtl.render(
      <RunProvider
        adapter={{
          ...adapter,
          start,
          support: () => ({ supported: true, canStart: true, canConfigure: true }),
        }}
      >
        <Launch />
      </RunProvider>,
    )
    // The agent, model and effort are one row of picks; there is no Options fold.
    expect(view.container.querySelector("details")).toBeNull()
    const choose = async (next: NativeAgent) => {
      rtl.fireEvent.keyDown(view.getByRole("combobox", { name: "Task agent: agent" }), {
        key: "ArrowDown",
      })
      await rtl.within(document.body).findByRole("listbox")
      chooseOption(rtl, rtl.within(document.body).getByRole("option", { name: AGENT_NAMES[next] }))
    }
    if (agent === "claude-code") await choose("codex")
    await choose(agent)
    const button = view.getByRole("button", { name: "Start here" })
    await rtl.waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    rtl.fireEvent.click(button)
    await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(start.mock.calls[0]?.[0]).toMatchObject({
      agent,
      settings: {
        model: coordinator[agent],
        effort: "xhigh",
      },
    })
  },
)

test("Start here is the neutral button while the header carries Approve Plan, the filled one otherwise", () => {
  const runs = () => ({
    ...createDemoRunAdapter(),
    support: () => ({ supported: true, canStart: true, canConfigure: true }),
  })
  const card = (task: ReturnType<typeof detail>) =>
    rtl.render(
      <RunProvider adapter={runs()}>
        <TaskAgentLaunch
          task={task}
          config={DEFAULT_CONFIG}
          installed={installedOf()}
          onChange={() => {}}
          onCopy={() => {}}
        />
      </RunProvider>,
    )
  const building = card(detail({ stage: "implement", implementStart: null }))
  expect(building.getByRole("button", { name: "Start here" }).className).toContain("primary")
  rtl.cleanup()
  const approving = card(
    detail({
      stage: "plan",
      gate: { target: "01-plan.md", opened: 1, decision: "pending" } as never,
    }),
  )
  expect(approving.getByRole("button", { name: "Start here" }).className).not.toContain("primary")
})

const installedOf = (): SubagentModels[] =>
  NATIVE_AGENTS.map((id) => ({
    agent: id,
    label: AGENT_NAMES[id],
    runnable: true,
    file: "",
    models: [],
    current: null,
    recommended: "",
    effort: null,
    efforts: [],
  }))

test("approval does not end the conversation: a shipped task keeps its launch card; archived and abandoned are closed", () => {
  const adapter = createDemoRunAdapter()
  const render = (patch: Parameters<typeof detail>[0]) =>
    rtl.render(
      <RunProvider adapter={adapter}>
        <TaskAgentLaunch
          task={detail(patch)}
          config={DEFAULT_CONFIG}
          installed={[]}
          onChange={() => {}}
          onCopy={() => {}}
        />
      </RunProvider>,
    )
  // biome-ignore lint/suspicious/noExplicitAny: only the pull request's state is read
  const open = render({ stage: "shipped", pullRequest: { state: "open" } as any })
  expect(open.getByRole("heading", { name: "Continue review" })).toBeTruthy()
  expect(open.queryByText(/This task is closed/)).toBeNull()
  expect(open.getByRole("button", { name: "Start here" })).toBeTruthy()
  open.unmount()
  const landing = render({
    stage: "shipped",
    landing: { state: "landing", base: "main", branch: "feat/x", approvedHead: "abc", since: [] },
  })
  expect(landing.queryByText(/This task is closed/)).toBeNull()
  expect(landing.getByRole("button", { name: "Start here" })).toBeTruthy()
  landing.unmount()
  const landed = render({
    stage: "shipped",
    landing: {
      state: "landed",
      how: "contains",
      at: 1,
      base: "main",
      branch: null,
      approvedHead: "abc",
      since: [],
    },
  })
  expect(landed.queryByText(/This task is closed/)).toBeNull()
  expect(landed.getByRole("button", { name: "Start here" })).toBeTruthy()
  landed.unmount()
  const archived = render({ stage: "shipped", archived: true })
  expect(archived.getByText(/This task is closed/)).toBeTruthy()
  expect(archived.queryByRole("button", { name: "Start here" })).toBeNull()
  archived.unmount()
  const abandoned = render({ stage: "abandoned" })
  expect(abandoned.getByText(/This task is closed/)).toBeTruthy()
})
