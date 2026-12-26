// Point and ask with no agent working on a Library artifact (decisions 15.5.2, row 5): the field
// shows the agent · model · effort picker and Send starts that agent through the panel's own start,
// in one step. Not started, the words wait in the panel. With an agent working, nothing changes.
// And in the Plan's preview dialog (row 6), the words go to the planner's session, else stay as the
// screen's feedback.

import { afterAll, afterEach, expect, jest, test } from "bun:test"
import type { RunAdapter, RunWindow } from "../../src/ui/run-context.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { useArtifactStart, useAskedStart, takeAskedStart, artifactOfAskKey, shareInstalledAgents } =
  await import("../../src/ui/quick-ask/agent-start.ts")
const { artifactAskKey } = await import("../../src/ui/quick-ask/deliver.ts")
const { previewDelivery } = await import("../../src/ui/artifact/use-preview-ask.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const address = { scope: "project" as const, id: "pay", file: "checkout/index.html" }
const key = artifactAskKey(address)
const draft = { id: "d", text: "Make it blue", files: [] as File[] }

function adapter(runs: RunWindow[]): RunAdapter {
  return {
    list: async () => runs,
    start: async () => runs[0] as RunWindow,
    control: async () => undefined,
    attach: () => {
      throw new Error("unused")
    },
    support: () => ({ supported: true, canStart: true }),
  }
}

function harness(runs: RunWindow[], stage: () => Promise<{ status: "staged"; where: "panel" }>) {
  let start!: ReturnType<typeof useArtifactStart>
  function Probe() {
    start = useArtifactStart(key, stage, "Claude Code")
    return null
  }
  rtl.render(
    <RunProvider adapter={adapter(runs)}>
      <Probe />
    </RunProvider>,
  )
  return () => start
}

test("a quick-message key names its artifact", () => {
  expect(artifactOfAskKey(key)).toEqual(address)
  expect(artifactOfAskKey("pay~task")).toBeNull()
})

test("no agent working: the field picks one, and Send starts it through the panel in one step", async () => {
  shareInstalledAgents([
    { agent: "claude-code", runnable: true } as never,
    { agent: "codex", runnable: true } as never,
  ])
  let staged = 0
  const read = harness([], async () => {
    staged += 1
    return { status: "staged", where: "panel" }
  })
  await rtl.waitFor(() => expect(read()).not.toBeNull())
  expect(read()?.choice.agent).toBe("claude-code")
  rtl.act(() => read()?.choose({ agent: "codex" }))
  expect(read()?.choice.agent).toBe("codex")
  const sent = read()?.send(draft)
  // The panel's start card takes the start the bar asked for, with the bar's choice.
  await rtl.waitFor(() => expect(staged).toBe(1))
  const asked = takeAskedStart(address)
  expect(asked?.choice.agent).toBe("codex")
  asked?.done(true)
  expect(await sent).toEqual({ status: "delivered", where: "conversation" })
})

test("not started: the words wait in the panel", async () => {
  const read = harness([], async () => ({ status: "staged", where: "panel" }))
  await rtl.waitFor(() => expect(read()).not.toBeNull())
  const sent = read()?.send(draft)
  let asked: ReturnType<typeof takeAskedStart>
  await rtl.waitFor(() => {
    asked ??= takeAskedStart(address)
    expect(asked).toBeDefined()
  })
  asked?.done(false)
  expect(await sent).toEqual({ status: "staged", where: "panel" })
})

test("a start the panel never takes ends after its wait, and the bar stops showing it as asked", async () => {
  const read = harness([], async () => ({ status: "staged", where: "panel" }))
  await rtl.waitFor(() => expect(read()).not.toBeNull())
  let pending = false
  function Watch() {
    pending = useAskedStart(address)
    return null
  }
  rtl.render(<Watch />)
  jest.useFakeTimers()
  try {
    let sent: Promise<unknown> | undefined
    rtl.act(() => {
      sent = read()?.send(draft)
    })
    expect(pending).toBe(true)
    rtl.act(() => {
      jest.advanceTimersByTime(21_000)
    })
    expect(pending).toBe(false)
    expect(await sent).toEqual({ status: "staged", where: "panel" })
  } finally {
    jest.useRealTimers()
  }
})

test("an agent already working: the field sends to it as before", async () => {
  const working = {
    id: "r1",
    agent: "claude-code",
    status: "running",
    generation: 1,
    purpose: { kind: "artifact", ...address, revision: "r", request: "x" },
  } as unknown as RunWindow
  const read = harness([working], async () => ({ status: "staged", where: "panel" }))
  await rtl.act(async () => {
    await Bun.sleep(20)
  })
  expect(read()).toBeNull()
})

test("losing the chosen provider keeps the request in Quick Ask instead of staging it for a replacement", async () => {
  const given = [
    { agent: "claude-code", runnable: true } as never,
    { agent: "codex", runnable: true } as never,
  ]
  shareInstalledAgents(given)
  let staged = 0
  const read = harness([], async () => {
    staged += 1
    return { status: "staged", where: "panel" }
  })
  await rtl.waitFor(() => expect(read()).not.toBeNull())
  rtl.act(() => read()?.choose({ agent: "claude-code" }))
  rtl.act(() => shareInstalledAgents(given.slice(1)))
  expect(read()?.choice.agent).toBe("claude-code")
  expect(await read()?.send(draft)).toMatchObject({ status: "failed" })
  expect(staged).toBe(0)
  expect(takeAskedStart(address)).toBeUndefined()
})

test("a stopped artifact session still owns the request even when another provider is available", async () => {
  const stopped = {
    id: "original-run",
    agent: "claude-code",
    status: "stopped",
    generation: 1,
    purpose: { kind: "artifact", ...address, revision: "r", request: "x" },
  } as unknown as RunWindow
  shareInstalledAgents([{ agent: "codex", runnable: true } as never])
  const read = harness([stopped], async () => ({ status: "staged", where: "panel" }))
  await rtl.act(async () => {
    await Bun.sleep(20)
  })
  expect(read()).toBeNull()
})

test("the preview's words go to the planner; with no session open they stay as the screen's feedback", async () => {
  const comments: { file: string; text: string; place: unknown }[] = []
  const deliver = previewDelivery(
    {
      task: "pay~nobody-listens",
      mark: () => {
        throw new Error("unused")
      },
      comment: async (file, text, place) => {
        comments.push({ file, text, place })
      },
    },
    () => "artifacts/billing.html",
  )
  // The words alone, as the person reads them back; where they belong goes beside them.
  const context = {
    target: { kind: "task", endpointScope: "http://127.0.0.1:1", project: "pay", task: "pay~x" },
    title: "Billing",
    page: "artifacts/billing.html",
    revision: "sha256:a",
    section: "element-12-194",
    quote: "Pay",
  } as never
  const place = { x: 12, y: 194, kind: "element" as const, target: { text: "Pay" } }
  expect(await deliver({ ...draft, context }, place as never)).toEqual({
    status: "queued",
    where: "conversation",
  })
  expect(comments).toEqual([
    { file: "artifacts/billing.html", text: "Make it blue", place: place as never },
  ])
  // Files cannot ride along as feedback: the field keeps them and says why.
  const withFile = await deliver({ ...draft, files: [new File(["x"], "a.png")] })
  expect(withFile.status).toBe("failed")
})
