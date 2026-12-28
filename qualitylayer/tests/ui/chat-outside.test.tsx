import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { appendFile } from "node:fs/promises"
import type { ServerWebSocket } from "bun"
import { useCallback, useMemo, useState } from "react"
import { outsideConversationResponse } from "../../src/server/conversation.ts"
import { type EventSocketData, eventSockets } from "../../src/server/event-socket.ts"
import {
  outsideStreamInterest,
  prepareOutsideConversationWatch,
} from "../../src/server/outside-conversation-watch.ts"
import { Sessions } from "../../src/server/sessions.ts"
import { Hub, LIVE_EVENT_MS } from "../../src/server/watch.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { outsideFixture } from "../helpers/outsideConversation.ts"

const rtl = await mountDom()
const { OutsideLead } = await import("../../src/ui/run/OutsideLead.tsx")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter, demoRun } = await import("../../src/ui/demo/agent-window.ts")
const { detail } = await import("../helpers/uiFixtures.ts")
const { OutsideConversation } = await import("../../src/ui/run/OutsideConversation.tsx")
const { OutsideConversationInterestContext, useEventStream } = await import("../../src/ui/hooks.ts")
type Interest = import("../../src/ui/hooks.ts").OutsideConversationInterest
const originalFetch = globalThis.fetch
const originalSocket = globalThis.WebSocket
const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState")
afterEach(() => {
  rtl.cleanup()
  globalThis.fetch = originalFetch
  globalThis.WebSocket = originalSocket
  if (originalVisibility) Object.defineProperty(document, "visibilityState", originalVisibility)
  else Reflect.deleteProperty(document, "visibilityState")
})

test("native append reaches the visible outside question through the one existing stream; hide and close release interest", async () => {
  const f = await outsideFixture()
  const sessions = new Sessions(f.repo.ctx)
  const session = await sessions.reuse(null, true)
  const hub = new Hub()
  const events = eventSockets(hub, { sessions, now: () => f.repo.ctx.clock.now() })
  const prepared = await prepareOutsideConversationWatch(f.repo.ctx, f.interest, { factor: 1 })
  if (!prepared) throw new Error("Dummy native record did not resolve")
  const instances: TestStream[] = []
  const messages: string[] = []
  class TestStream {
    closed = false
    onopen: (() => void) | null = null
    onerror: (() => void) | null = null
    onclose: (() => void) | null = null
    onmessage: ((event: MessageEvent) => void) | null = null
    socket: ServerWebSocket<EventSocketData>
    constructor(readonly url: string) {
      const interest = outsideStreamInterest(new URL(url))
      if (interest === false) throw new Error("Unexpected stream query")
      if (interest && JSON.stringify(interest) !== JSON.stringify(f.interest))
        throw new Error("Wrong native interest")
      this.socket = {
        data: { kind: "events", session, ...(interest ? { outside: prepared } : {}) },
        getBufferedAmount: () => 0,
        send: (text: string) => {
          messages.push(JSON.parse(text).type)
          this.onmessage?.(new MessageEvent("message", { data: text }))
          return 1
        },
        close: () => {
          this.closed = true
          this.onclose?.()
        },
      } as unknown as ServerWebSocket<EventSocketData>
      instances.push(this)
      queueMicrotask(() => {
        if (!this.closed) {
          this.onopen?.()
          events.open(this.socket)
        }
      })
    }
    close() {
      this.closed = true
      events.close(this.socket)
    }
  }
  globalThis.WebSocket = TestStream as unknown as typeof WebSocket
  globalThis.fetch = mock(async () =>
    outsideConversationResponse(
      f.repo.ctx,
      f.interest.task,
      new Request("http://localhost/outside"),
      false,
    ),
  ) as unknown as typeof fetch
  const task = detail({
    id: f.interest.task,
    type: "chat",
    stage: "chat",
    title: "Outside updates",
  })
  const lead = {
    agent: "codex" as const,
    session: f.key,
    sessionId: f.session,
    folder: f.repo.dir,
    phase: "planning" as const,
    events: [],
    since: Date.now(),
  }
  function Bridge({ shown = true }: { shown?: boolean }) {
    const [interest, setInterest] = useState<Interest | null>(null)
    const register = useCallback((value: Interest) => {
      setInterest(value)
      return () => setInterest((current) => (current === value ? null : current))
    }, [])
    const context = useMemo(() => ({ interest, register }), [interest, register])
    useEventStream("/stream", true, task.id, interest)
    return (
      <OutsideConversationInterestContext value={context}>
        {shown ? <OutsideConversation task={task} lead={lead} name="Codex" /> : null}
      </OutsideConversationInterestContext>
    )
  }
  try {
    const view = rtl.render(<Bridge />)
    await rtl.waitFor(() => expect(instances.filter((s) => !s.closed)).toHaveLength(1))
    await rtl.waitFor(() => expect(instances.at(-1)?.url).toContain("expectedSession="))
    await view.findByText("Nothing has been said in this session yet.")
    expect(view.queryByRole("button", { name: /Using request_user_input/ })).toBeNull()
    const before = messages.filter((type) => type === "live-changed").length
    const row = {
      type: "response_item",
      payload: {
        type: "function_call",
        call_id: "arrived-question",
        name: "request_user_input",
        arguments: JSON.stringify({
          questions: [
            {
              id: "q1",
              header: "Colour",
              question: "Which colour?",
              options: [{ label: "Amber" }, { label: "Other" }],
            },
          ],
        }),
      },
    }
    await appendFile(f.path, `${JSON.stringify(row)}\n`)
    await rtl.waitFor(
      () =>
        expect(messages.filter((type) => type === "live-changed").length).toBeGreaterThan(before),
      { timeout: LIVE_EVENT_MS + 2500 },
    )
    const nativeCall = await view.findByRole(
      "button",
      { name: /Using request_user_input/ },
      { timeout: LIVE_EVENT_MS + 2500 },
    )
    rtl.fireEvent.click(nativeCall)
    expect(view.getByText(/Which colour\?/)).toBeTruthy()
    expect(view.getByText("Answer in Codex")).toBeTruthy()
    expect(view.container.querySelector(".cv-native-question")).toBeNull()
    expect(instances.filter((s) => !s.closed)).toHaveLength(1)
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" })
    rtl.fireEvent(document, new Event("visibilitychange"))
    await rtl.waitFor(() =>
      expect(new URL(instances.at(-1)?.url ?? "http://invalid/?missing").search).toBe(""),
    )
    expect(instances.filter((s) => !s.closed)).toHaveLength(1)
    expect(hub.size).toBe(1)
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })
    rtl.fireEvent(document, new Event("visibilitychange"))
    await rtl.waitFor(() => expect(instances.at(-1)?.url).toContain("expectedSession="))
    view.rerender(<Bridge shown={false} />)
    await rtl.waitFor(() =>
      expect(new URL(instances.at(-1)?.url ?? "http://invalid/?missing").search).toBe(""),
    )
    expect(instances.filter((s) => !s.closed)).toHaveLength(1)
    view.unmount()
    expect(instances.every((s) => s.closed)).toBe(true)
    expect(hub.size).toBe(0)
  } finally {
    for (const stream of instances) stream.close()
    await f.w.cleanup()
  }
})
afterAll(() => unmountDom(rtl))

test("Chat takeover waits for outside stop, retains native context and keeps a refused takeover retryable", async () => {
  globalThis.fetch = mock(async () =>
    Response.json({
      run: demoRun("running"),
      snapshot: { agent: "codex", source: "none", cursor: "one", events: [], truncated: false },
    }),
  ) as unknown as typeof fetch
  const adapter = createDemoRunAdapter()
  let refuse = true
  const start = mock(async (request: Parameters<typeof adapter.start>[0]) => {
    if (refuse) throw new Error("This native session is alive in another terminal.")
    return adapter.start(request)
  })
  const now = Date.now()
  const outside = {
    agent: "codex",
    session: "key",
    sessionId: "same-native-thread",
    folder: "/tmp/repo",
    phase: "planning" as const,
    events: [],
    since: now,
  }
  const signals = {
    agent: "codex",
    hook: null,
    tool: null,
    transcript: null,
    cli: null,
    question: null,
    process: "alive" as const,
    end: null,
    agents: [],
  }
  const task = detail({
    id: "repo~chat",
    type: "chat",
    stage: "chat",
    outside,
    live: { signals, progress: null, needs: [], refusal: null, question: null },
  })
  const render = (stopped: boolean) => (
    <RunProvider
      adapter={{ ...adapter, start, support: () => ({ supported: true, canStart: true }) }}
    >
      <OutsideLead
        task={{
          ...task,
          live: {
            progress: null,
            needs: [],
            refusal: null,
            question: null,
            signals: stopped ? { ...signals, process: "gone", stoppedAt: now } : signals,
          },
        }}
        continueHere={<p>Fresh launch</p>}
      />
    </RunProvider>
  )
  const view = rtl.render(render(false))
  rtl.fireEvent.click(view.getByRole("button", { name: "Continue it here" }))
  expect(start).not.toHaveBeenCalled()
  view.rerender(render(true))
  await view.findByRole("alert")
  expect(start).toHaveBeenCalledTimes(1)
  expect(view.queryByText("Fresh launch")).toBeNull()
  refuse = false
  rtl.fireEvent.click(view.getByRole("button", { name: "Continue it here" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(2))
  expect(start.mock.calls[1]?.[0]).toMatchObject({
    purpose: { kind: "task", task: task.id },
    resumeNative: "same-native-thread",
    cwd: "/tmp/repo",
  })
})

test("outside Codex Chat shows its native history and answer destination", async () => {
  globalThis.fetch = mock(async () =>
    Response.json({
      run: {
        id: "outside",
        generation: 1,
        agent: "codex",
        purpose: { kind: "task", task: "repo~chat" },
        task: "repo~chat",
        nativeSession: "thread",
        cwd: "/tmp/repo",
        status: "running",
        startedAt: new Date().toISOString(),
        title: "Outside",
        resumeLine: "",
      },
      snapshot: {
        source: "codex",
        cursor: "one",
        reset: true,
        events: [{ id: "one", kind: "assistant", text: "Own native history" }],
        state: "idle",
        question: {
          id: "pick",
          agent: "codex",
          answerable: false,
          questions: [
            { id: "q", header: "Scope", question: "Which scope?", options: [{ label: "All" }] },
          ],
        },
      },
    }),
  ) as unknown as typeof fetch
  const task = {
    id: "repo~chat",
    helpers: [],
    type: "chat",
    stage: "chat",
    title: "Outside",
    outside: {
      agent: "codex",
      session: "key",
      sessionId: "thread",
      folder: "/tmp/repo",
      phase: "planning",
      events: [],
      since: Date.now(),
    },
  } as unknown as TaskDetail
  const view = rtl.render(<OutsideLead task={task} continueHere={<p>Start here</p>} />)
  await view.findByText("Own native history")
  expect(view.getByText("Answer in Codex")).toBeTruthy()
  expect(await view.findByRole("button", { name: "Continue it here" })).toBeTruthy()
})
