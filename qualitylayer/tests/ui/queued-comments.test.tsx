// A comment that waits in the App behind an agent's menu: it is its page's own until the agent has it. It is
// typed once, comes back when the session ends or the words are taken back, and outlives loading the App again;
// what was typed in the composer comes back into it.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { MessageDraft } from "../../src/ui/agent-window/conversation/context-draft.ts"
import type { RetainedDrafts } from "../../src/ui/agent-window/conversation/draft-handoff.ts"
import type { TerminalOptions } from "../../src/ui/agent-window/view.ts"
import type { EditNote } from "../../src/ui/artifact/edit/edit-notes.ts"
import type { RunAdapter, RunWindow } from "../../src/ui/run-context.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { RunProvider, useOptionalRuns } = await import("../../src/ui/run-context.tsx")
const { AgentSidebarHarness } = await import("../helpers/AgentSidebarHarness.tsx")
const { sendQuickAsk } = await import("../../src/ui/quick-ask/deliver.ts")
const { pruneDrafts, retainDrafts, retainedDrafts } = await import(
  "../../src/ui/agent-window/conversation/draft-handoff.ts"
)
const { followResume, takeBack } = await import(
  "../../src/ui/agent-window/conversation/draft-queue.ts"
)
const { reopened, sentNotes, useEditNotes } = await import(
  "../../src/ui/artifact/edit/note-store.ts"
)
const { store, stored } = await import("../../src/ui/stored-files.ts")

afterEach(() => {
  rtl.cleanup()
  pruneDrafts(new Set())
  sessionStorage.clear()
})
afterAll(() => unmountDom(rtl))

const base = {
  ...{ id: "run", agent: "codex", cwd: "/tmp/project", task: "task", generation: 1 },
  ...{ purpose: { kind: "task", task: "task" }, status: "running", startPhase: "ready" },
  ...{ startedAt: "2026-10-12T12:00:00Z", updatedAt: "2026-10-12T12:00:00Z", title: "A task" },
  ...{ idempotencyKey: "test", nativeSession: "synthetic", canResume: true },
  firstPromptAt: "2026-10-12T12:00:01Z",
  viewer: {
    ...{ type: "viewer-state", generation: 1, controller: true, canType: true },
    ...{ canStop: true, canResize: true, canTakeControl: true },
  },
  settings: { perm: "own", typeFrom: "keyPaired", onQuit: "keep", windowMode: "open" },
} as unknown as RunWindow

/** The real Conversation of a session whose terminal shows a menu. */
async function behindMenu(control: RunAdapter["control"] = async () => undefined) {
  let now: RunWindow = { ...base, terminalPrompt: "menu" }
  let refresh = async () => {}
  const typed = mock((_text: string) => true)
  const adapter = {
    list: async () => [now],
    start: async () => now,
    control,
    attach: (_run: RunWindow, options: TerminalOptions) => ({
      mount: async () => options.onControl?.(() => true),
      ...{ write: () => {}, onInput: () => () => {}, sendInput: typed, resize: () => {} },
      ...{ focus: () => {}, dispose: () => {}, setTheme: () => {}, setVisible: () => {} },
    }),
    conversation: async () => ({
      ...{ question: null, checklist: null, agent: "codex", source: "transcript", state: "idle" },
      ...{ events: [{ id: "u1", kind: "user", text: "Go" }], cursor: "c1", truncated: false },
    }),
  } as unknown as RunAdapter
  function Refresh() {
    const runs = useOptionalRuns()
    refresh = async () => void (await runs?.refresh())
    return null
  }
  const view = rtl.render(
    <RunProvider adapter={adapter}>
      <Refresh />
      <AgentSidebarHarness agentRunId="run" agentView="conversation" />
    </RunProvider>,
  )
  await view.findByRole("log", { name: "Codex conversation" })
  return {
    ...{ view, typed },
    become: (patch: Partial<RunWindow>) => {
      now = { ...base, terminalPrompt: "menu", ...patch }
      return rtl.act(() => refresh())
    },
  }
}

const comment = (id: string): MessageDraft => ({
  ...{ id, text: `Say who approved it ${id}`, files: [], recorded: true },
})
async function queue(draft: MessageDraft) {
  let sent: Awaited<ReturnType<typeof sendQuickAsk>> | undefined
  await rtl.act(async () => {
    sent = await sendQuickAsk("task", draft)
  })
  if (sent?.status !== "queued") throw new Error(`not queued: ${sent?.status}`)
  const { received } = sent
  const heard = mock((_got: boolean) => {})
  void received?.then(heard)
  return { received, heard }
}

test("behind a menu a comment waits; the menu closes and the agent gets it, once", async () => {
  const { typed, become } = await behindMenu()
  const { received, heard } = await queue(comment("c1"))
  expect(typed).not.toHaveBeenCalled()
  expect(heard).not.toHaveBeenCalled()
  await become({ terminalPrompt: undefined })
  expect(await received).toBe(true)
  expect(typed.mock.calls.filter(([text]) => text.includes("Say who approved it"))).toHaveLength(1)
  expect(retainedDrafts("run")?.queue).toBeUndefined()
})

test("the session ends while it waits: the comment goes back to its page, typed words stay", async () => {
  const { typed, become } = await behindMenu()
  const { received } = await queue(comment("c2"))
  await queue({ id: "typed", text: "Typed in the box", files: [] })
  await become({ status: "stopped" })
  expect(await received).toBe(false)
  expect(retainedDrafts("run")?.queue?.items.map(({ id }) => id)).toEqual(["typed"])
  expect(typed).not.toHaveBeenCalled()
})

test("taken back, or removed from the queue, it never reaches the agent nor the composer", async () => {
  const { view, typed, become } = await behindMenu()
  const first = await queue(comment("c3"))
  await rtl.act(() => takeBack("c3"))
  expect(await first.received).toBe(false)
  const second = await queue(comment("c4"))
  const remove = view.getByRole("button", { name: "Remove from queue" })
  expect(remove.title).toContain("where you wrote them")
  rtl.fireEvent.click(remove)
  expect(await second.received).toBe(false)
  expect((view.getByRole("textbox", { name: "Message Codex" }) as HTMLTextAreaElement).value).toBe(
    "",
  )
  await become({ terminalPrompt: undefined })
  expect(typed).not.toHaveBeenCalled()
})

/** A stopped session: its Resume ends when the test says how. */
async function stopped() {
  const resumed = Promise.withResolvers<undefined>()
  const control = mock(async () => resumed.promise)
  const at = await behindMenu(control)
  await at.become({ status: "stopped", terminalPrompt: undefined })
  await at.view.findByText(/^Codex stopped/)
  return {
    ...{ ...at, control },
    goesOn: async () => {
      await at.become({ generation: 2, terminalPrompt: undefined, viewer: LATER })
      await rtl.act(async () => resumed.resolve(undefined))
    },
    fails: () => rtl.act(async () => resumed.reject(new Error("It did not start"))),
  }
}
const LATER = { ...base.viewer, generation: 2 } as NonNullable<RunWindow["viewer"]>
const times = (typed: { mock: { calls: [string][] } }, words: string) =>
  typed.mock.calls.filter(([text]) => text.includes(words)).length

test("a stopped session continues for a message and gets it, once", async () => {
  const { typed, control, goesOn } = await stopped()
  const { received } = await queue(comment("r1"))
  await queue({ id: "ask", text: "Quick question", files: [] })
  expect(control).toHaveBeenCalled()
  expect(stored<RetainedDrafts>("qualitylayer-drafts:")[0]?.[1].queue?.items).toHaveLength(2)
  await goesOn()
  expect(await received).toBe(true)
  await rtl.waitFor(() => expect(times(typed, "Quick question")).toBe(1))
  expect(times(typed, "Say who approved it r1")).toBe(1)
  expect(retainedDrafts("run")?.queue).toBeUndefined()
})

test("taken back before the session went on, a comment never blocks what waits behind it", async () => {
  const { typed, goesOn } = await stopped()
  const { received } = await queue(comment("r2"))
  await queue({ id: "ask", text: "Quick question", files: [] })
  await rtl.act(() => takeBack("r2"))
  expect(await received).toBe(false)
  await goesOn()
  await rtl.waitFor(() => expect(times(typed, "Quick question")).toBe(1))
  expect(times(typed, "Say who approved it")).toBe(0)
})

test("the session does not go on: the comment is its page's again, other words are in the composer", async () => {
  const { typed, fails } = await stopped()
  const { received } = await queue(comment("r3"))
  await queue({ id: "ask", text: "Quick question", files: [] })
  await fails()
  expect(await received).toBe(false)
  const left = retainedDrafts("run")
  expect([left?.current.text, left?.queue]).toEqual(["Quick question", undefined])
  expect(typed).not.toHaveBeenCalled()
})

test("a question that does not go out leaves what waited before it in the queue", async () => {
  const context = { label: "Plan", passage: "Bill" } as unknown as MessageDraft["context"]
  const earlier = { id: "earlier", text: "Then the tests", files: [], key: 1 }
  const asked = { id: "asked", text: "Why this?", files: [], context, key: 2, resumes: true }
  retainDrafts("run", {
    current: { text: "", files: [] },
    previous: [],
    queue: { generation: 1, nativeSession: "synthetic", items: [earlier, asked] },
  } as unknown as RetainedDrafts)
  followResume("run", Promise.resolve(false))
  await Promise.resolve()
  const left = retainedDrafts("run")
  expect(left?.queue?.items.map(({ text }) => text)).toEqual(["Then the tests"])
  expect(left?.current.text).toBe("Why this?")
})

test("the session goes on and ends at once: nothing waits for it any more", async () => {
  const { become } = await stopped()
  const { received } = await queue(comment("r4"))
  await queue({ id: "ask", text: "Quick question", files: [] })
  await become({ generation: 2, status: "failed", terminalPrompt: undefined })
  expect(await received).toBe(false)
  const left = retainedDrafts("run")
  expect([...(left ? [left.current, ...left.previous] : [])].map(({ text }) => text)).toEqual([
    "Quick question",
  ])
})

/** The words and files of a run as a page that was loaded again has them. */
async function afterReload(name: string) {
  await import(`../../src/ui/agent-window/conversation/draft-queue.ts?${name}`)
  const left = retainedDrafts("run")
  return left ? [left.current, ...left.previous] : []
}

test("loaded again before the session went on, a message to it is in the composer", async () => {
  await stopped()
  await queue({ id: "ask", text: "Quick question", files: [] })
  expect((await afterReload("resuming")).map(({ text }) => text)).toEqual(["Quick question"])
  expect(retainedDrafts("run")?.queue).toBeUndefined()
})

test("loaded again with more files than one draft holds: every word and every file is back", async () => {
  const four = (name: string) => [1, 2, 3, 4].map((n) => new File([name], `${name}-${n}.png`))
  const items = ["one", "two"].map((id, at) => ({ key: at, id, text: id, files: four(id) }))
  const current = { id: "now", text: "Still typing", files: [] }
  retainDrafts("run", { current, previous: [], queue: { generation: 1, items } })
  await rtl.waitFor(() => expect(JSON.stringify(sessionStorage)).toContain(btoa("two")))
  const back = await afterReload("many-files")
  expect(back.map(({ text }) => text)).toEqual(["one", "two", "Still typing"])
  expect(back.map(({ files }) => files.length)).toEqual([4, 4, 0])
})

const NOTE: EditNote = { id: "n1", text: "Shorter", files: [], variation: false, places: [] }
const notesOf = (page: string) => rtl.renderHook(() => useEditNotes(page)).result

test("the page keeps its comments until the agent got them, also ones changed meanwhile", async () => {
  const at = notesOf("project:p:one.html")
  rtl.act(() => at.current.save(NOTE))
  const { promise, resolve } = Promise.withResolvers<boolean>()
  let arrived = Promise.resolve(false)
  rtl.act(() => {
    arrived = sentNotes("project:p:one.html", [NOTE], { id: "m1", received: promise })
  })
  expect([at.current.queued, at.current.notes.length]).toEqual([true, 1])
  expect(stored("qualitylayer-notes:")).toHaveLength(1)
  const later = { ...NOTE, id: "n2" }
  rtl.act(() => at.current.save(later))
  await rtl.act(async () => {
    resolve(true)
    await arrived
  })
  expect([at.current.queued, at.current.notes]).toEqual([false, [later]])
})

test("Edit opens with a message that still waits taken back, and the comment in it", async () => {
  await behindMenu()
  const page = "task:task:page.html"
  const at = notesOf(page)
  rtl.act(() => at.current.save(NOTE))
  const { received } = await queue(comment("c5"))
  rtl.act(() => void sentNotes(page, [NOTE], { id: "c5", received }))
  const open = mock(() => {})
  await rtl.act(async () => {
    reopened(page, open)
    await received
  })
  await rtl.waitFor(() => expect(open).toHaveBeenCalledTimes(1))
  expect([at.current.queued, at.current.notes]).toEqual([false, [NOTE]])
})

test("loaded again: comments stand on their page, queued words are in the composer, no comment twice", async () => {
  const file = new File(["png"], "shot.png", { type: "image/png" })
  const at = notesOf("project:p:again.html")
  rtl.act(() => at.current.save({ ...NOTE, files: [file] }))
  const entry: RetainedDrafts = {
    current: { id: "now", text: "Still typing", files: [] },
    previous: [],
    queue: {
      generation: 1,
      items: [
        { key: 1, id: "typed", text: "Also the refund", files: [file] },
        { ...comment("c6"), key: 2 },
      ],
    },
  }
  expect(retainDrafts("run", entry)).toBe(true)
  await rtl.waitFor(() => expect(JSON.stringify(sessionStorage)).toContain(btoa("png")))
  // The modules as a page that was loaded again has them.
  const fresh = "?loaded-again"
  await import(`../../src/ui/agent-window/conversation/draft-queue.ts${fresh}`)
  const back = retainedDrafts("run")
  expect(back?.current.text).toBe("Also the refund\nStill typing")
  expect(await back?.current.files[0]?.text()).toBe("png")
  expect([back?.previous, back?.queue]).toEqual([[], undefined])
  const notes: typeof import("../../src/ui/artifact/edit/note-store.ts") = await import(
    `../../src/ui/artifact/edit/note-store.ts${fresh}`
  )
  const again = rtl.renderHook(() => notes.useEditNotes("project:p:again.html")).result.current
  expect([again.queued, again.notes[0]?.text]).toEqual([false, "Shorter"])
  expect(await again.notes[0]?.files[0]?.text()).toBe("png")
})

test("a file too large for the store is left out, its words are kept", () => {
  const real = sessionStorage
  const small = {
    setItem: (key: string, value: string) => {
      if (value.length > 80) throw new Error("full")
      real.setItem(key, value)
    },
  }
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: small })
  try {
    store("big:one", { text: "Words", files: [new File(["x"], "shot.png")] })
    store("big:two", { text: "Words".repeat(100) })
  } finally {
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: real })
  }
  expect(stored("big:")).toEqual([["one", { text: "Words", files: [] }]])
})
