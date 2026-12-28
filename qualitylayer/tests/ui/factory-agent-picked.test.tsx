// The field to ask an agent opens on the agent the person picked last, as New task does.
import { afterAll, afterEach, expect, test } from "bun:test"
import { DEFAULT_CONFIG, type PlanningLaunch } from "../../src/core/config-values.ts"
import type { RunWindow } from "../../src/ui/run-context.tsx"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { FactoryAsk } = await import("../../src/ui/factory/FactoryAsk.tsx")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
const { lastPickedStart } = await import("../../src/ui/planning-start.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const picked: PlanningLaunch = {
  at: 200,
  agent: "codex",
  model: "gpt-6.1-sol",
  effort: "low",
  perm: "bypass",
  permMode: "full-access",
  runWhere: "app",
  works: "checkout",
}
const config = {
  ...DEFAULT_CONFIG,
  planning: { ...DEFAULT_CONFIG.planning, lastStart: picked },
}
const refined = (at: number) =>
  ({
    agent: "pi",
    startedAt: new Date(at).toISOString(),
    startPhase: "ready",
    purpose: { kind: "factory" },
    settings: { model: DEFAULT_CONFIG.planning.defaults.pi.model, effort: "high", perm: "own" },
  }) as unknown as RunWindow

const open = (installed: string[]) =>
  rtl.render(
    <RunProvider adapter={{ ...createDemoRunAdapter(), list: async () => [] }}>
      <FactoryAsk
        factoryRef={{ projectId: "p", checkoutId: "c", factoryId: "delivery" }}
        relDir=".qualitylayer/factories/delivery"
        stage={null}
        broken={null}
        open
        onOpen={() => {}}
        onStarted={() => {}}
        onStarting={() => {}}
        settings={{
          config,
          installed: installed.map((agent) => ({ agent, runnable: true, models: [] })) as never,
        }}
        onBegin={async () => {}}
      />
    </RunProvider>,
  )

test("the first request opens on the agent picked last, with its model and effort", async () => {
  const fields = await open(["claude-code", "codex"]).findByTestId("agent-launch-fields")
  expect(fields.textContent).toContain("Codex")
  expect(fields.textContent).toContain("Low")
})

test("an agent that is no longer installed is not offered again", async () => {
  const fields = await open(["claude-code"]).findByTestId("agent-launch-fields")
  expect(fields.textContent).toContain("Claude Code")
})

test("the newer pick counts, from a new task or an earlier change", () => {
  expect(lastPickedStart(config, [refined(100)])?.agent).toBe("codex")
  expect(lastPickedStart(config, [refined(300)])?.agent).toBe("pi")
})
