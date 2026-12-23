// Wherever the App starts an agent it says when that agent's own permission prompts are off, from the
// same settings the start uses, and says nothing when they are on.

import { afterAll, afterEach, describe, expect, test } from "bun:test"
import type { ReactNode } from "react"
import { type Config, DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { SubagentModels } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ArtifactAgentLaunch } = await import("../../src/ui/run/ArtifactAgentLaunch.tsx")
const { NewArtifactDialog } = await import("../../src/ui/artifacts/NewArtifactDialog.tsx")
const { QuickAskField } = await import("../../src/ui/quick-ask/QuickAskField.tsx")
const { useArtifactStart, ArtifactDefaults } = await import("../../src/ui/quick-ask/agent-start.ts")
const { artifactAskKey } = await import("../../src/ui/quick-ask/deliver.ts")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const installed = [{ agent: "codex", label: "Codex", models: [], runnable: true }] as never
const prompting: Config = { ...DEFAULT_CONFIG, perm: "own" }
const promptFree: Config = { ...DEFAULT_CONFIG, perm: "bypass" }
const address = { scope: "project" as const, id: "shop", file: "checkout/index.html" }

function Field({ config }: { config: Config }) {
  const start = useArtifactStart(
    artifactAskKey(address),
    async () => ({ status: "staged", where: "panel" }),
    "Codex",
  )
  if (!start) return null
  return (
    <ArtifactDefaults.Provider value={config}>
      <QuickAskField
        mark={{ kind: "text", place: "Checkout", quote: "Pay", at: { x: 1, y: 1 } } as never}
        agentName="Codex"
        where="conversation"
        failed={null}
        start={start}
        onClose={() => {}}
        onSend={() => {}}
      />
    </ArtifactDefaults.Provider>
  )
}

const starts: Record<string, (config: Config) => ReactNode> = {
  "the artifact's agent card": (config) => (
    <ArtifactAgentLaunch
      address={address}
      title="Checkout"
      installed={installed as SubagentModels[]}
      config={config}
    />
  ),
  "New artifact": (config) => (
    <NewArtifactDialog
      projects={[{ id: "shop", name: "shop", paths: ["/fixture/shop"], lastSeen: 1 }]}
      initialProject=""
      installed={installed as SubagentModels[]}
      config={config}
      onCreate={async () => ({}) as never}
      onOpen={() => {}}
      onClose={() => {}}
    />
  ),
  "the point-and-ask field": (config) => (
    <ArtifactDefaults.Provider value={config}>
      <Field config={config} />
    </ArtifactDefaults.Provider>
  ),
}

async function show(node: ReactNode) {
  const adapter = createDemoRunAdapter()
  const view = rtl.render(
    <RunProvider
      adapter={{
        ...adapter,
        list: async () => [],
        support: () => ({ supported: true, canStart: true, canConfigure: true }),
      }}
    >
      {node}
    </RunProvider>,
  )
  await rtl.act(async () => {
    await Bun.sleep(20)
  })
  return view
}

describe("Runs without permission prompts", () => {
  for (const [where, start] of Object.entries(starts)) {
    test(`${where} says it, with the way to change it`, async () => {
      const view = await show(start(promptFree))
      const line = view.getByTestId("permissions-off")
      expect(line.textContent).toContain("Runs without permission prompts")
      expect(line.querySelector("button")).toBeNull()
      expect(line.querySelector("a")?.getAttribute("href")).toBe("#/settings/agents")
    })
    test(`${where} says nothing while the agent asks`, async () => {
      const view = await show(start(prompting))
      expect(view.queryByTestId("permissions-off")).toBeNull()
    })
  }
})

test("New artifact is ready for the only project there is", async () => {
  const view = await show(starts["New artifact"]?.(promptFree))
  rtl.fireEvent.change(view.getByLabelText(/^Name/), { target: { value: "Checkout" } })
  const blank = view.getByRole("button", { name: "Create blank" })
  expect(blank.hasAttribute("disabled")).toBe(false)
})
