import { afterAll, afterEach, expect, mock, setSystemTime, test } from "bun:test"
import type { CommandCatalog } from "../../src/core/conversation/commands/types.ts"
import type { ConversationEvent } from "../../src/core/conversation/types.ts"
import type { ConversationProps } from "../../src/ui/agent-window/conversation/Conversation.tsx"
import type { RunWindow } from "../../src/ui/run-context.tsx"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { Conversation } = await import("../../src/ui/agent-window/conversation/Conversation.tsx")
const { createPulse } = await import("../../src/ui/agent-window/conversation/useConversation.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
const run: RunWindow = {
  id: "commands",
  agent: "claude-code",
  cwd: "/fixture",
  purpose: { kind: "task", task: "task" },
  generation: 1,
  status: "running",
  startedAt: "2026-10-20T00:00:00Z",
  updatedAt: "2026-10-20T00:00:00Z",
  idempotencyKey: "commands",
  startPhase: "ready",
  title: "Task",
  resumeLine: "",
}
const catalog: CommandCatalog = {
  agent: "claude-code",
  skills: [
    {
      id: "external",
      name: "external-review",
      description: "An external review skill from this project",
      invocation: "/external-review",
      source: "project",
    },
  ],
  complete: false,
  issues: ["native-state"],
}
function show(extra: Partial<ConversationProps> = {}) {
  const send = mock(() => true),
    command = mock(async () => true),
    loadCommands = mock(async () => catalog),
    terminal = mock(() => {})
  const props: ConversationProps = {
    run,
    agentName: "Claude Code",
    on: true,
    active: true,
    started: true,
    waiting: false,
    readOnly: false,
    busy: false,
    canInterrupt: true,
    canResume: false,
    viewer: {
      type: "viewer-state",
      generation: 1,
      controller: true,
      canType: true,
      canStop: true,
      canResize: true,
      canTakeControl: true,
    },
    load: async () => ({
      question: null,
      checklist: null,
      agent: "claude-code",
      source: "transcript",
      cursor: "one",
      events: [{ id: "hello", kind: "user", text: "Keep this task" }],
      truncated: false,
      state: "idle",
      workers: [],
    }),
    output: createPulse(),
    send,
    command,
    supportsCommands: ["compact", "fresh"],
    loadCommands,
    onShowTerminal: terminal,
    onInterrupt: () => {},
    onTakeControl: () => {},
    onResume: () => {},
    ...extra,
  }
  return {
    view: rtl.render(<Conversation {...props} />),
    send,
    command,
    loadCommands,
    terminal,
    props,
  }
}
test("typing filters one on-demand catalog; selecting an external skill inserts without sending", async () => {
  const h = show()
  const field = await h.view.findByRole("textbox")
  expect(h.loadCommands).not.toHaveBeenCalled()
  rtl.fireEvent.change(field, { target: { value: "/" } })
  await h.view.findByRole("option", { name: /An external review skill/ })
  rtl.fireEvent.change(field, { target: { value: "/external" } })
  rtl.fireEvent.change(field, { target: { value: "/external-review" } })
  expect(h.loadCommands).toHaveBeenCalledTimes(1)
  expect(h.send).not.toHaveBeenCalled()
  expect(h.command).not.toHaveBeenCalled()
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  expect((field as HTMLTextAreaElement).value).toBe("/external-review ")
  expect(h.send).not.toHaveBeenCalled()
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Send" }))
  expect(h.send).toHaveBeenCalledWith("/external-review")
})
test("Codex $ completion preserves provider token and keyboard selection does not execute", async () => {
  const value = {
    ...catalog,
    agent: "codex" as const,
    skills: catalog.skills.map((skill) => ({ ...skill, invocation: "$external-review" })),
  }
  const load = mock(async () => value)
  const h = show({ run: { ...run, agent: "codex" }, agentName: "Codex", loadCommands: load })
  const field = await h.view.findByRole("textbox")
  rtl.fireEvent.change(field, { target: { value: "$" } })
  await h.view.findByRole("option", { name: /An external review skill/ })
  rtl.fireEvent.keyDown(field, { key: "Enter", isComposing: true })
  expect(h.send).not.toHaveBeenCalled()
  expect((field as HTMLTextAreaElement).value).toBe("$")
  rtl.fireEvent.keyDown(field, { key: "Tab" })
  expect((field as HTMLTextAreaElement).value).toBe("$external-review ")
  expect(h.send).not.toHaveBeenCalled()
  expect(h.command).not.toHaveBeenCalled()
})
test("compact and fresh actions require confirmation, never raw PTY message sends", async () => {
  const h = show()
  const field = await h.view.findByRole("textbox")
  rtl.fireEvent.change(field, { target: { value: "/compact" } })
  await h.view.findByRole("option", { name: /Compact conversation/ })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  expect(h.command).not.toHaveBeenCalled()
  expect(h.send).not.toHaveBeenCalled()
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Compact" }))
  await rtl.waitFor(() => expect(h.command).toHaveBeenCalledWith("compact"))
  expect(h.send).not.toHaveBeenCalled()
})
test("Compact empties the message field, and its notice goes once the conversation is compacted", async () => {
  const output = createPulse()
  const events: ConversationEvent[] = [
    { id: "hello", kind: "user", text: "Keep this task" },
    { id: "end", kind: "turn-end" },
  ]
  const h = show({
    output,
    load: async () => ({
      question: null,
      checklist: null,
      agent: "claude-code",
      source: "transcript",
      cursor: `at-${events.length}`,
      events: [...events],
      truncated: false,
      state: "idle",
      workers: [],
    }),
  })
  const field = (await h.view.findByRole("textbox")) as HTMLTextAreaElement
  rtl.fireEvent.change(field, { target: { value: "/compact" } })
  await h.view.findByRole("option", { name: /Compact conversation/ })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Compact" }))
  await h.view.findByText(/^Compaction requested/)
  expect(field.value).toBe("")
  events.push({ id: "done", kind: "compaction" })
  // Output is read at most once a second.
  setSystemTime(Date.now() + 1_100)
  try {
    output.notify()
    await rtl.waitFor(() => expect(h.view.queryByText(/^Compaction requested/)).toBeNull())
  } finally {
    setSystemTime()
  }
})
test("unknown native commands open Terminal and retain the draft", async () => {
  const h = show()
  const field = await h.view.findByRole("textbox")
  rtl.fireEvent.change(field, { target: { value: "/login" } })
  await h.view.findByRole("option", { name: /More agent commands/ })
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Send" }))
  expect(h.terminal).toHaveBeenCalledTimes(1)
  expect(h.send).not.toHaveBeenCalled()
  expect((field as HTMLTextAreaElement).value).toBe("/login")
})
test("a refused fresh action preserves text and file objects for retry", async () => {
  const file = new File(["kept bytes"], "note.txt", { type: "text/plain" })
  const command = mock(async () => false)
  const h = show({
    command,
    draft: { id: "kept", text: "/clear", files: [file] },
    onDraft: () => {},
  })
  const field = await h.view.findByRole("textbox")
  await h.view.findByRole("option", { name: /Start a fresh conversation/ })
  rtl.fireEvent.keyDown(field, { key: "Enter" })
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Start fresh" }))
  await h.view.findByText("The agent did not accept this action. Your draft is kept.")
  expect((field as HTMLTextAreaElement).value).toBe("/clear")
  expect(h.props.draft?.files[0]).toBe(file)
  expect(await h.props.draft?.files[0]?.text()).toBe("kept bytes")
  expect(h.send).not.toHaveBeenCalled()
})
test("watch-only and child history surfaces do not discover personal skill metadata", async () => {
  const h = show({
    viewer: {
      type: "viewer-state",
      generation: 1,
      controller: false,
      canType: false,
      canStop: true,
      canResize: false,
      canTakeControl: false,
    },
    draft: { id: "watch", text: "/", files: [] },
  })
  await h.view.findByRole("textbox")
  expect(h.view.queryByRole("listbox")).toBeNull()
  expect(h.loadCommands).not.toHaveBeenCalled()
})

test("a pasted compact argument cannot bypass command ownership checks or lose its instructions", async () => {
  const h = show({
    draft: { id: "arguments", text: "/compact keep the audit trail", files: [] },
    onDraft: () => {},
  })
  await h.view.findByRole("textbox")
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Send" }))
  expect(h.command).not.toHaveBeenCalled()
  expect(h.send).not.toHaveBeenCalled()
  expect(h.terminal).toHaveBeenCalledTimes(1)
})

test("provider-specific skill prefixes do not hijack ordinary currency or native file references", async () => {
  const h = show()
  const field = await h.view.findByRole("textbox")
  rtl.fireEvent.change(field, { target: { value: "$100" } })
  expect(h.loadCommands).not.toHaveBeenCalled()
  expect(h.view.queryByRole("listbox")).toBeNull()
  rtl.fireEvent.change(field, { target: { value: "@notes.txt" } })
  expect(h.loadCommands).not.toHaveBeenCalled()
  rtl.fireEvent.click(h.view.getByRole("button", { name: "Send" }))
  expect(h.send).toHaveBeenCalledWith("@notes.txt")
})
