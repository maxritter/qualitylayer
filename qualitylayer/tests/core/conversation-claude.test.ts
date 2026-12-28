import { describe, expect, test } from "bun:test"
import { claudeState, mapClaude } from "../../src/core/conversation/claude.ts"
import { CONVERSATION_LIMITS, type ConversationEvent } from "../../src/core/conversation/types.ts"

const jsonl = (...records: object[]) => records.map((r) => JSON.stringify(r)).join("\n")
let counter = 0
const uuid = () => `u${++counter}`
const base = (extra: object = {}) => ({
  uuid: uuid(),
  timestamp: "2026-10-19T10:00:00.000Z",
  isSidechain: false,
  ...extra,
})
const prompt = (text: string, extra: object = {}) =>
  base({ type: "user", message: { role: "user", content: text }, ...extra })
const assistantRecord = (
  content: object[],
  message: { id?: string; model?: string; usage?: object } = {},
  extra: object = {},
) =>
  base({
    type: "assistant",
    message: {
      id: message.id ?? `msg_${uuid()}`,
      model: message.model ?? "claude-opus-5-5",
      role: "assistant",
      content,
      usage: message.usage ?? { input_tokens: 1, output_tokens: 2 },
    },
    ...extra,
  })
const toolUse = (id: string, name: string, input: object) => ({
  type: "tool_use",
  id,
  name,
  input,
})
const result = (id: string, content: unknown, extra: object = {}, record: object = {}) =>
  base({
    type: "user",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: id, content, ...extra }],
    },
    ...record,
  })

const map = (...records: object[]) => mapClaude(jsonl(...records), claudeState())
const kinds = (events: ConversationEvent[]) => events.map((e) => e.kind)

describe("Claude user records", () => {
  test("only a person's prompts are user events", () => {
    const { events, usage } = map(
      prompt("Fix the build"),
      prompt("<system-reminder>be careful</system-reminder>"),
      prompt("Caveat: the messages below", { isMeta: true }),
      prompt("<task-notification><task-id>1</task-id></task-notification>"),
      prompt("<local-command-stdout>ok</local-command-stdout>"),
      prompt("[Request interrupted by user]"),
      prompt("Sub task brief", { isSidechain: true }),
      prompt("Please continue", { origin: { kind: "auto-continuation" } }),
      prompt("Reply from a peer", { origin: { kind: "peer", name: "x" } }),
      prompt("Thanks", { origin: { kind: "human" } }),
      prompt("This session is being continued from a previous conversation that ran out"),
    )
    expect(events.map((e) => (e.kind === "user" ? e.text : e.kind))).toEqual([
      "Fix the build",
      "Thanks",
    ])
    expect(usage?.turns).toBe(2)
  })

  test("slash commands and shell shortcuts keep what the person typed", () => {
    const { events } = map(
      prompt(
        "<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>main..HEAD</command-args>",
      ),
      prompt("<bash-input>git status</bash-input>"),
      prompt("<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>"),
    )
    // The shortcut comes a second time under its own id, marked as run (the test below).
    const shown = [...new Map(events.map((event) => [event.id, event])).values()]
    expect(shown.map((e) => (e.kind === "user" ? e.text : e.kind))).toEqual([
      "/review main..HEAD",
      "! git status",
    ])
  })

  test("a command Claude Code ran by itself is marked: no turn follows it", () => {
    const command = (name: string) =>
      prompt(
        `<command-name>${name}</command-name>\n<command-message>x</command-message>\n<command-args></command-args>`,
      )
    const { events } = map(
      command("/review"),
      command("/compact"),
      prompt("<local-command-stdout>Compacted</local-command-stdout>"),
      prompt("<bash-input>git status</bash-input>"),
      prompt("<bash-stdout>clean</bash-stdout><bash-stderr></bash-stderr>"),
    )
    const last = new Map(events.map((event) => [event.id, event]))
    expect([...last.values()].map((e) => (e.kind === "user" ? [e.text, e.local] : e.kind))).toEqual(
      [
        ["/review", undefined],
        ["/compact", true],
        ["! git status", true],
      ],
    )
  })

  test("text blocks and attached images make one prompt", () => {
    const { events } = map(
      base({
        type: "user",
        message: {
          role: "user",
          content: [
            { type: "text", text: "What is wrong here?" },
            { type: "image", source: { type: "base64", data: "AAAA" } },
          ],
        },
      }),
    )
    expect(events).toMatchObject([
      {
        kind: "user",
        text: "What is wrong here?",
        attachments: [{ name: "Image 1", type: "image/unknown" }],
      },
    ])
  })

  test("a prompt's text is bounded", () => {
    const { events } = map(prompt("x".repeat(CONVERSATION_LIMITS.textChars + 500)))
    const text = events[0]?.kind === "user" ? events[0].text : ""
    expect(text.length).toBeLessThan(CONVERSATION_LIMITS.textChars + 60)
    expect(text).toContain("500 more characters")
  })
})

describe("Claude assistant records", () => {
  test("text and thinking become events; empty and redacted thinking do not", () => {
    const { events } = map(
      assistantRecord(
        [{ type: "thinking", thinking: "Check the lockfile first.", signature: "s" }],
        {},
        {
          thinkingDurationMs: 4200,
        },
      ),
      assistantRecord([{ type: "thinking", thinking: "", signature: "s" }]),
      assistantRecord([{ type: "redacted_thinking", data: "zz" }]),
      assistantRecord([{ type: "text", text: "The lockfile is stale." }]),
      assistantRecord([{ type: "text", text: "   " }]),
    )
    expect(events).toMatchObject([
      { kind: "thinking", text: "Check the lockfile first.", seconds: 4 },
      { kind: "assistant", text: "The lockfile is stale." },
    ])
  })

  test("an API error becomes an error, Claude Code's own filler stays quiet", () => {
    const { events } = map(
      assistantRecord(
        [{ type: "text", text: "No response requested." }],
        { model: "<synthetic>" },
        {
          isApiErrorMessage: false,
        },
      ),
      assistantRecord(
        [{ type: "text", text: "API Error: connection lost" }],
        { model: "<synthetic>" },
        {
          isApiErrorMessage: true,
        },
      ),
    )
    expect(events).toMatchObject([{ kind: "error", text: "API Error: connection lost" }])
  })

  test("an unknown content block is one unknown event", () => {
    const { events } = map(assistantRecord([{ type: "container_upload", file_id: "f" }]))
    expect(events).toMatchObject([{ kind: "unknown", label: "container_upload" }])
  })

  test("event ids are stable across reads of the same record", () => {
    const record = assistantRecord([
      { type: "text", text: "Done." },
      toolUse("t1", "Read", { file_path: "/a.ts" }),
    ])
    const first = mapClaude(jsonl(record), claudeState())
    const second = mapClaude(jsonl(record), claudeState())
    expect(first.events.map((e) => e.id)).toEqual(second.events.map((e) => e.id))
    expect(new Set(first.events.map((e) => e.id)).size).toBe(2)
  })
})

describe("Claude tool calls", () => {
  const call = (name: string, input: object) => {
    const { events } = map(assistantRecord([toolUse("c1", name, input)]))
    const event = events[0]
    if (event?.kind !== "tool") throw new Error("not a tool event")
    return event
  }

  test("each tool maps to a kind and its main argument", () => {
    const table: [string, object, string, string | undefined][] = [
      ["Read", { file_path: "/src/a.ts" }, "read", "/src/a.ts"],
      ["Write", { file_path: "/src/b.ts", content: "x" }, "write", "/src/b.ts"],
      ["Edit", { file_path: "/src/c.ts", old_string: "a", new_string: "b" }, "edit", "/src/c.ts"],
      ["MultiEdit", { file_path: "/src/d.ts", edits: [] }, "edit", "/src/d.ts"],
      ["NotebookEdit", { notebook_path: "/n.ipynb", new_source: "1" }, "edit", "/n.ipynb"],
      ["Grep", { pattern: "TODO" }, "search", "TODO"],
      ["Glob", { pattern: "**/*.ts" }, "search", "**/*.ts"],
      ["LS", { path: "/src" }, "list", "/src"],
      ["Bash", { command: "bun test" }, "shell", "bun test"],
      ["WebFetch", { url: "https://example.com" }, "web", "https://example.com"],
      ["WebSearch", { query: "bun docs" }, "web", "bun docs"],
      ["TodoWrite", { todos: [{}, {}, {}] }, "todo", "3 items"],
      ["TaskCreate", { subject: "Write tests" }, "todo", "Write tests"],
      ["TaskUpdate", { taskId: "4", status: "completed" }, "todo", "#4"],
      ["mcp__browser__navigate", { url: "https://example.com" }, "mcp", "https://example.com"],
      ["Skill", { skill: "deploy" }, "other", "deploy"],
    ]
    for (const [name, input, tool, target] of table) {
      const event = call(name, input)
      expect([name, event.tool, event.target]).toEqual([name, tool, target])
      expect(event.callId).toBe("c1")
    }
  })

  test("QualityLayer commands are their own tool with the subcommand", () => {
    const event = call("Bash", { command: "qualitylayer plan validate --json" })
    expect(event).toMatchObject({ tool: "qualitylayer", detail: "plan validate" })
  })

  test("a subagent call carries its task and type", () => {
    const event = call("Agent", {
      description: "Review the diff",
      subagent_type: "general-purpose",
      prompt: "Look at everything",
    })
    expect(event).toMatchObject({
      tool: "subagent",
      target: "Review the diff",
      detail: "general-purpose",
    })
    expect(call("Task", { description: "Old name", prompt: "x" }).tool).toBe("subagent")
  })

  test("a multi-line command is one line in the row and whole in the input", () => {
    const event = call("Bash", { command: "echo one\necho two" })
    expect(event.target).toBe("echo one echo two")
    expect(event.input).toContain("echo one\\necho two")
  })

  test("an input larger than its limit is bounded", () => {
    const event = call("Write", { file_path: "/big", content: "y".repeat(10_000) })
    expect(event.input?.length).toBeLessThan(CONVERSATION_LIMITS.inputChars + 60)
  })
})

describe("Claude tool results", () => {
  test("a read says how many lines it returned", () => {
    const { events } = map(
      assistantRecord([toolUse("r1", "Read", { file_path: "/a.ts" })]),
      result(
        "r1",
        "     1\tconst a = 1\n     2\tconst b = 2",
        {},
        {
          toolUseResult: {
            type: "text",
            file: { filePath: "/a.ts", numLines: 126, totalLines: 400 },
          },
        },
      ),
    )
    expect(events[1]).toMatchObject({
      kind: "tool-result",
      callId: "r1",
      ok: true,
      summary: "126 lines",
    })
  })

  test("a failed shell call is not ok and says its exit code", () => {
    const { events } = map(
      assistantRecord([toolUse("b1", "Bash", { command: "false" })]),
      result("b1", "Exit code 1\nboom", { is_error: true }),
      assistantRecord([toolUse("b2", "Bash", { command: "true" })]),
      result("b2", "", {}, { toolUseResult: { stdout: "", stderr: "", interrupted: false } }),
    )
    const results = events.filter((e) => e.kind === "tool-result")
    expect(results).toMatchObject([
      { callId: "b1", ok: false, summary: "exit 1", output: "Exit code 1\nboom" },
      { callId: "b2", ok: true, summary: "exit 0" },
    ])
    expect(results[1]).not.toHaveProperty("output")
  })

  test("output is bounded", () => {
    const { events } = map(
      assistantRecord([toolUse("b1", "Bash", { command: "cat big" })]),
      result("b1", "z".repeat(CONVERSATION_LIMITS.outputChars * 2)),
    )
    const output = events[1]?.kind === "tool-result" ? (events[1].output ?? "") : ""
    expect(output.length).toBeLessThan(CONVERSATION_LIMITS.outputChars + 60)
  })

  test("result content given as parts is joined", () => {
    const { events } = map(
      assistantRecord([toolUse("m1", "mcp__x__y", {})]),
      result("m1", [
        { type: "text", text: "first" },
        { type: "text", text: "second" },
      ]),
    )
    expect(events[1]).toMatchObject({ output: "first\nsecond" })
  })

  test("an edit's result carries the diff of its input", () => {
    const { events } = map(
      assistantRecord([
        toolUse("e1", "Edit", {
          file_path: "/a.ts",
          old_string: "one\ntwo",
          new_string: "uno\ndos\ntres",
        }),
      ]),
      result("e1", "The file /a.ts has been updated."),
    )
    expect(events[1]).toMatchObject({
      kind: "tool-result",
      ok: true,
      summary: "+3 -2",
      diff: { path: "/a.ts", added: 3, removed: 2 },
    })
  })

  test("a write counts every line as added; a failed edit carries no diff", () => {
    const { events } = map(
      assistantRecord([
        toolUse("w1", "Write", { file_path: "/n.ts", content: "a\nb\nc" }),
        toolUse("e1", "Edit", { file_path: "/a.ts", old_string: "x", new_string: "y" }),
      ]),
      result("w1", "File created"),
      result("e1", "<tool_use_error>String to replace not found in file.</tool_use_error>", {
        is_error: true,
      }),
    )
    const [write, edit] = events.filter((e) => e.kind === "tool-result")
    expect(write).toMatchObject({ ok: true, diff: { path: "/n.ts", added: 3, removed: 0 } })
    expect(edit).toMatchObject({ ok: false, summary: "String to replace not found in file." })
    expect(edit).not.toHaveProperty("diff")
  })

  test("MultiEdit sums its edits", () => {
    const { events } = map(
      assistantRecord([
        toolUse("m1", "MultiEdit", {
          file_path: "/a.ts",
          edits: [
            { old_string: "a", new_string: "b\nc" },
            { old_string: "d\ne", new_string: "f" },
          ],
        }),
      ]),
      result("m1", "Applied 2 edits"),
    )
    expect(events[1]).toMatchObject({ diff: { added: 3, removed: 3 } })
  })

  test("searches count their hits", () => {
    const { events } = map(
      assistantRecord([
        toolUse("g1", "Grep", { pattern: "x", output_mode: "content" }),
        toolUse("g2", "Grep", { pattern: "y" }),
        toolUse("g3", "Glob", { pattern: "*.zz" }),
      ]),
      result("g1", "a.ts:1:x\na.ts:9:x\nb.ts:2:x"),
      result("g2", "a.ts\nb.ts"),
      result("g3", "No files found"),
    )
    expect(
      events
        .filter((e) => e.kind === "tool-result")
        .map((e) => e.kind === "tool-result" && e.summary),
    ).toEqual(["3 matches", "2 files", "no matches"])
  })

  test("a result whose call was not seen still becomes a result", () => {
    const { events } = map(result("late", "ok"))
    expect(events).toMatchObject([{ kind: "tool-result", callId: "late", ok: true }])
  })
})

describe("Claude usage", () => {
  const usage = (input: number, output: number, read = 0, write = 0) => ({
    input_tokens: input,
    output_tokens: output,
    cache_read_input_tokens: read,
    cache_creation_input_tokens: write,
  })

  test("one API message counts once however many records carry it", () => {
    const { usage: total } = map(
      prompt("go"),
      assistantRecord([{ type: "thinking", thinking: "hm" }], {
        id: "m1",
        usage: usage(10, 5, 100, 20),
      }),
      assistantRecord([{ type: "text", text: "a" }], { id: "m1", usage: usage(10, 40, 100, 20) }),
      assistantRecord([toolUse("t", "Read", { file_path: "/a" })], {
        id: "m1",
        usage: usage(10, 40, 100, 20),
      }),
      assistantRecord([{ type: "text", text: "b" }], { id: "m2", usage: usage(1, 7, 160, 4) }),
    )
    expect(total).toMatchObject({
      model: "claude-opus-5-5",
      input: 11,
      output: 47,
      cacheRead: 260,
      cacheWrite: 24,
      contextUsed: 165,
      turns: 1,
    })
  })

  test("a repeated message, as in a resumed session, is not counted twice", () => {
    const record = assistantRecord([{ type: "text", text: "a" }], { id: "m1", usage: usage(10, 5) })
    const state = claudeState()
    mapClaude(jsonl(record), state)
    const { usage: total } = mapClaude(jsonl(record), state)
    expect(total).toMatchObject({ input: 10, output: 5 })
  })

  test("the synthetic model and a subagent's calls do not set model or context", () => {
    const { usage: total } = map(
      assistantRecord([{ type: "text", text: "a" }], { id: "m1", usage: usage(100, 5) }),
      assistantRecord(
        [{ type: "text", text: "side" }],
        { id: "m2", model: "claude-haiku-5-5", usage: usage(9000, 5) },
        {
          isSidechain: true,
        },
      ),
      assistantRecord([{ type: "text", text: "No response requested." }], {
        id: "m3",
        model: "<synthetic>",
        usage: usage(0, 0),
      }),
    )
    expect(total).toMatchObject({ model: "claude-opus-5-5", contextUsed: 100, input: 9100 })
  })

  test("the cost is only what the record states", () => {
    expect(map(assistantRecord([{ type: "text", text: "a" }])).usage).not.toHaveProperty("costUsd")
    const { usage: priced } = map(
      assistantRecord([{ type: "text", text: "a" }]),
      { type: "cost-state", totalCostUSD: 1.5, modelUsage: {} },
      { type: "cost-state", totalCostUSD: 2.25, modelUsage: {} },
    )
    expect(priced?.costUsd).toBe(2.25)
  })

  test("no records of use give no usage", () => {
    expect(map({ type: "permission-mode", permissionMode: "default" }).usage).toBeUndefined()
  })

  test("the context window follows the model, and a long call shows the long window", () => {
    const window = (model: string, input = 10) =>
      map(assistantRecord([{ type: "text", text: "a" }], { model, usage: usage(input, 1) })).usage
        ?.contextWindow
    expect(window("claude-opus-5-5")).toBe(1_000_000)
    expect(window("claude-sonnet-5-5")).toBe(1_000_000)
    expect(window("claude-opus-5-6")).toBe(1_000_000)
    expect(window("claude-sonnet-5-6")).toBe(1_000_000)
    expect(window("gemini-4-neon-eu")).toBe(1_000_000)
    expect(window("claude-fable-5-1")).toBe(1_000_000)
    expect(window("claude-opus-4-7")).toBe(1_000_000)
    expect(window("claude-opus-4-6")).toBe(200_000)
    expect(window("claude-sonnet-4-5-20250929")).toBe(200_000)
    expect(window("claude-haiku-4-5-20251001")).toBe(200_000)
    expect(window("claude-sonnet-4-6[1m]")).toBe(1_000_000)
    expect(window("claude-sonnet-4-6", 350_000)).toBe(1_000_000)
    expect(window("some-future-model")).toBeUndefined()
    expect(window("some-future-model", 350_000)).toBe(1_000_000)
  })
})

describe("Claude session records", () => {
  test("a compact boundary is a compaction with its token counts", () => {
    const { events, usage } = map(
      assistantRecord([{ type: "text", text: "a" }], {
        usage: { input_tokens: 5, cache_read_input_tokens: 900 },
      }),
      base({
        type: "system",
        subtype: "compact_boundary",
        content: "Conversation compacted",
        compactMetadata: { trigger: "auto", preTokens: 905, postTokens: 120 },
      }),
    )
    expect(events[1]).toMatchObject({ kind: "compaction", before: 905, after: 120 })
    expect(usage?.contextUsed).toBe(120)
  })

  test("a compact summary without a boundary is still a compaction", () => {
    const { events } = map(prompt("This session is being continued…", { isCompactSummary: true }))
    expect(kinds(events)).toEqual(["compaction"])
    const boundary = base({ type: "system", subtype: "compact_boundary", compactMetadata: {} })
    const summary = prompt("This session is being continued…", {
      isCompactSummary: true,
      parentUuid: (boundary as { uuid: string }).uuid,
    })
    expect(kinds(map(boundary, summary).events)).toEqual(["compaction"])
  })

  test("a turn's duration is a turn end", () => {
    const { events } = map(
      base({ type: "system", subtype: "turn_duration", durationMs: 4100, messageCount: 9 }),
    )
    expect(events).toMatchObject([{ kind: "turn-end", durationMs: 4100 }])
  })

  test("chatter stays quiet, an error and an unfamiliar subtype do not", () => {
    const { events } = map(
      base({ type: "system", subtype: "stop_hook_summary", hookCount: 2 }),
      base({ type: "system", subtype: "informational", content: "Tip", level: "info" }),
      base({ type: "system", subtype: "api_error", content: "Overloaded", level: "error" }),
      base({ type: "system", subtype: "brand_new_thing" }),
      { type: "attachment", attachment: { type: "date" } },
      { type: "api-request", params: {} },
      { type: "file-history-snapshot" },
      { type: "queue-operation", operation: "enqueue" },
    )
    expect(events).toMatchObject([
      { kind: "error", text: "Overloaded" },
      { kind: "unknown", label: "system: brand_new_thing" },
    ])
  })
})

describe("Claude messages taken in mid-turn", () => {
  const queued = (origin: object, extra: object = {}) =>
    base({
      type: "attachment",
      timestamp: "2026-11-05T10:00:05.000Z",
      attachment: {
        type: "queued_command",
        prompt: "Synthetic steering words",
        source_uuid: "steer-1",
        commandMode: "prompt",
        origin,
        timestamp: "2026-11-05T10:00:04.000Z",
        ...extra,
      },
    })

  test("the person's message absorbed mid-turn is their user message, once, at the time they sent it", () => {
    const { events } = map(queued({ kind: "human" }), queued({ kind: "human" }))
    expect(events).toEqual([
      {
        id: "steer-1",
        at: "2026-11-05T10:00:04.000Z",
        kind: "user",
        text: "Synthetic steering words",
      },
    ])
  })

  test("a task notification or a peer's queued input is nobody's message", () => {
    const { events } = map(
      queued(
        { kind: "task-notification", producer: "session-task" },
        { commandMode: "task-notification" },
      ),
      queued({ kind: "peer" }, { source_uuid: "peer-1" }),
      queued({ kind: "human" }, { source_uuid: "note-1", commandMode: "task-notification" }),
    )
    expect(events.filter((event) => event.kind === "user")).toEqual([])
  })
})

describe("Claude subagents", () => {
  const notification = (id: string, status = "completed") =>
    `<task-notification><task-id>${id}</task-id><status>${status}</status></task-notification>`
  const queuedCompletion = (id: string, extra: object = {}) =>
    base({
      type: "attachment",
      attachment: {
        type: "queued_command",
        commandMode: "task-notification",
        origin: { kind: "task-notification", producer: "session-task" },
        prompt: notification(id),
        ...extra,
      },
    })

  test("trusted native queued completions leave only the one unfinished child", () => {
    const state = claudeState()
    for (let index = 0; index < 9; index++)
      mapClaude(
        jsonl(
          assistantRecord([toolUse(`call-${index}`, "Agent", {})]),
          result(
            `call-${index}`,
            "Started",
            {},
            {
              toolUseResult: { agentId: `child-${index}`, isAsync: true },
            },
          ),
        ),
        state,
      )
    const completions = [7, 2, 5, 0, 3, 1, 6, 4].map((index) => queuedCompletion(`child-${index}`))
    const done = mapClaude(jsonl(...completions), state)
    expect(done.workers).toMatchObject([{ id: "child-8", callId: "call-8" }])
    expect(done.events).toEqual([])
    expect(mapClaude(jsonl(...completions.reverse()), state).workers).toEqual(done.workers)
    expect(
      mapClaude(jsonl(base({ type: "system", subtype: "turn_duration", durationMs: 100 })), state)
        .workers,
    ).toEqual(done.workers)
  })

  test("queued notifications require the exact native envelope and a terminal status", () => {
    const state = claudeState()
    mapClaude(
      jsonl(
        assistantRecord([toolUse("call", "Agent", {})]),
        result("call", "Started", {}, { toolUseResult: { agentId: "child", isAsync: true } }),
      ),
      state,
    )
    for (const extra of [
      { origin: undefined },
      { origin: { kind: "human", producer: "session-task" } },
      { origin: { kind: "task-notification", producer: "other" } },
      { commandMode: "prompt" },
      { type: "task_status" },
      { prompt: `Quoted: ${notification("child")}` },
      { prompt: notification("child", "running") },
      { prompt: notification("unrelated-child") },
    ])
      expect(mapClaude(jsonl(queuedCompletion("child", extra)), state).workers).toHaveLength(1)
    for (const status of ["completed", "failed", "killed", "stopped"]) {
      mapClaude(
        jsonl(
          assistantRecord([toolUse(`call-${status}`, "Agent", {})]),
          result(
            `call-${status}`,
            "Started",
            {},
            {
              toolUseResult: { agentId: "child", isAsync: true },
            },
          ),
        ),
        state,
      )
      expect(
        mapClaude(
          jsonl(queuedCompletion("child", { prompt: notification("child", status) })),
          state,
        ).workers,
      ).toEqual([])
    }
  })

  test("evicting ordinary pending call metadata cannot strand a finished Agent worker", () => {
    for (const async of [false, true]) {
      const state = claudeState()
      mapClaude(jsonl(assistantRecord([toolUse("old-agent", "Agent", {})])), state)
      for (let index = 0; index < 401; index++)
        mapClaude(jsonl(assistantRecord([toolUse(`read-${index}`, "Read", {})])), state)
      expect(state.calls["old-agent"]).toBeUndefined()
      expect(Object.keys(state.calls)).toHaveLength(400)
      const finished = mapClaude(
        jsonl(
          result(
            "old-agent",
            "Done",
            {},
            {
              toolUseResult: { agentId: "child", isAsync: async },
            },
          ),
        ),
        state,
      )
      expect(finished.workers).toHaveLength(async ? 1 : 0)
      if (async) {
        expect(finished.workers?.[0]?.id).toBe("child")
        expect(mapClaude(jsonl(queuedCompletion("child")), state).workers).toEqual([])
      }
    }
  })

  test("an async worker survives its parent's turn end and a terminal notification clears it", () => {
    const state = claudeState()
    const first = mapClaude(
      jsonl(
        assistantRecord([
          toolUse("worker-call", "Agent", {
            description: "Find the model",
            subagent_type: "Explore",
          }),
        ]),
        result(
          "worker-call",
          "started",
          {},
          { toolUseResult: { agentId: "child1", isAsync: true, status: "async_launched" } },
        ),
        base({ type: "system", subtype: "turn_duration", durationMs: 100 }),
      ),
      state,
    )
    expect(first.workers).toMatchObject([
      { id: "child1", callId: "worker-call", name: "Explore", task: "Find the model" },
    ])
    const done = mapClaude(
      jsonl(
        prompt(
          "<task-notification><task-id>child1</task-id><status>completed</status></task-notification>",
          { isMeta: true },
        ),
      ),
      state,
    )
    expect(done.workers).toEqual([])
    expect(done.events).toEqual([])
  })

  test("a synchronous worker result completes it, and failed background work also clears", () => {
    const state = claudeState()
    expect(
      mapClaude(
        jsonl(assistantRecord([toolUse("sync", "Agent", { subagent_type: "Explore" })])),
        state,
      ).workers,
    ).toHaveLength(1)
    expect(mapClaude(jsonl(result("sync", "Done")), state).workers).toEqual([])
    mapClaude(
      jsonl(
        assistantRecord([toolUse("bg", "Agent", {})]),
        result("bg", "Started", {}, { toolUseResult: { agentId: "bg1", isAsync: true } }),
      ),
      state,
    )
    expect(
      mapClaude(
        jsonl(
          prompt(
            "<task-notification><task-id>bg1</task-id><status>failed</status></task-notification>",
            { origin: { kind: "task-notification", producer: "session-task" } },
          ),
        ),
        state,
      ).workers,
    ).toEqual([])
  })

  test("a child's own transcript reports its own model and context instead of the parent's", () => {
    const state = claudeState("parent-call")
    const mapped = mapClaude(
      jsonl(
        assistantRecord(
          [{ type: "text", text: "Working" }],
          {
            model: "claude-opus-5-5",
            usage: { input_tokens: 20, output_tokens: 3, cache_read_input_tokens: 100 },
          },
          { isSidechain: true, agentId: "child" },
        ),
      ),
      state,
    )
    expect(mapped.usage).toMatchObject({
      model: "claude-opus-5-5",
      contextUsed: 120,
      contextWindow: 1_000_000,
      input: 20,
      output: 3,
      cacheRead: 100,
    })
  })

  test("quoted or human-supplied task notifications cannot complete a worker", () => {
    const state = claudeState()
    mapClaude(
      jsonl(
        assistantRecord([toolUse("bg", "Agent", {})]),
        result("bg", "Started", {}, { toolUseResult: { agentId: "child", isAsync: true } }),
      ),
      state,
    )
    const notification =
      "<task-notification><task-id>child</task-id><status>completed</status></task-notification>"
    for (const record of [
      prompt(notification),
      prompt(`Here is a quoted notification: ${notification}`, { origin: { kind: "human" } }),
      prompt(notification, { isMeta: true, origin: { kind: "human" } }),
    ]) {
      expect(mapClaude(jsonl(record), state).workers).toHaveLength(1)
    }
    expect(
      mapClaude(
        jsonl(
          prompt(notification, {
            origin: { kind: "task-notification", producer: "session-task", runId: "native-run" },
          }),
        ),
        state,
      ).workers,
    ).toEqual([])
  })

  test("worker metadata and agent aliases are bounded, with explicit uncertainty after overflow", () => {
    const state = claudeState()
    for (let index = 0; index < 450; index++) {
      mapClaude(
        jsonl(
          assistantRecord([toolUse(`call-${index}`, "Agent", {})]),
          result(
            `call-${index}`,
            "Started",
            {},
            { toolUseResult: { agentId: `child-${index}`, isAsync: true } },
          ),
        ),
        state,
      )
    }
    expect(Object.keys(state.workers)).toHaveLength(CONVERSATION_LIMITS.workers)
    expect(Object.keys(state.agents).length).toBeLessThanOrEqual(400)
    expect(state.workersIncomplete).toBe(true)
    for (const worker of Object.values(state.workers)) {
      mapClaude(
        jsonl(
          prompt(
            `<task-notification><task-id>${worker.id}</task-id><status>completed</status></task-notification>`,
            { origin: { kind: "task-notification", producer: "session-task" } },
          ),
        ),
        state,
      )
    }
    const final = mapClaude("", state)
    expect(final.workers).toEqual([])
    expect(final.workersIncomplete).toBe(true)
  })

  test("child telemetry never retains raw edit or shell payloads in pending calls", () => {
    const state = claudeState("parent")
    mapClaude(
      jsonl(
        assistantRecord([
          toolUse("write", "Write", { file_path: "/file", content: "secret payload".repeat(1000) }),
          toolUse("bash", "Bash", { command: "long command".repeat(1000) }),
          toolUse("wait", "TaskOutput", {
            task_id: "child",
            output_mode: "content",
            other: "large".repeat(1000),
          }),
        ]),
      ),
      state,
    )
    expect(state.calls.write?.input).toEqual({})
    expect(state.calls.write?.diff).toBeUndefined()
    expect(state.calls.bash?.input).toEqual({})
    expect(state.calls.wait?.input).toEqual({ task_id: "child", output_mode: "content" })
  })

  test("child usage accounting is bounded and withdraws unknown totals instead of double counting", () => {
    const child = claudeState("parent")
    const rows = Array.from({ length: 1100 }, (_, index) =>
      assistantRecord(
        [],
        { id: `message-${index}`, usage: { input_tokens: 1, output_tokens: 2 } },
        { isSidechain: true },
      ),
    )
    const capped = mapClaude(jsonl(...rows), child)
    expect(Object.keys(child.messages).length).toBeLessThanOrEqual(1024)
    expect(capped.usage).toBeNull()
    expect(mapClaude(jsonl(rows[0] as object), child).usage).toBeNull()
    // Parent accounting retains its existing contract.
    const parent = mapClaude(jsonl(...rows), claudeState())
    expect(parent.usage?.input).toBe(1100)
  })

  test("a sidechain record hangs on the call that started its agent", () => {
    const state = claudeState()
    mapClaude(
      jsonl(
        assistantRecord([
          toolUse("task1", "Agent", { description: "Dig", subagent_type: "general-purpose" }),
        ]),
        result(
          "task1",
          "started",
          {},
          { toolUseResult: { agentId: "a1", status: "async_launched", isAsync: true } },
        ),
      ),
      state,
    )
    const { events } = mapClaude(
      jsonl(
        assistantRecord(
          [toolUse("inner", "Read", { file_path: "/x" })],
          {},
          { isSidechain: true, agentId: "a1" },
        ),
        result("inner", "x", {}, { isSidechain: true, agentId: "a1" }),
        assistantRecord([{ type: "text", text: "main again" }]),
      ),
      state,
    )
    expect(events.map((e) => e.parent)).toEqual(["task1", "task1", undefined])
  })

  test("a subagent's own transcript can be told its parent call", () => {
    const state = claudeState("task9")
    const { events } = mapClaude(
      jsonl(
        prompt("The brief for the agent", { isSidechain: true }),
        assistantRecord([{ type: "text", text: "On it" }], {}, { isSidechain: true }),
      ),
      state,
    )
    expect(events).toMatchObject([{ kind: "assistant", parent: "task9" }])
  })

  test("a stream-json parent id is honoured", () => {
    const { events } = map(
      assistantRecord([{ type: "text", text: "hi" }], {}, { parent_tool_use_id: "toolu_p" }),
    )
    expect(events[0]?.parent).toBe("toolu_p")
  })
})

describe("Claude incremental reading", () => {
  const session = [
    prompt("Add a test"),
    assistantRecord([{ type: "thinking", thinking: "Plan it" }], {
      id: "m1",
      usage: { input_tokens: 3, output_tokens: 2 },
    }),
    assistantRecord(
      [toolUse("e1", "Edit", { file_path: "/a.ts", old_string: "a", new_string: "b" })],
      {
        id: "m1",
        usage: { input_tokens: 3, output_tokens: 9 },
      },
    ),
    result("e1", "updated"),
    assistantRecord([{ type: "text", text: "Done" }], {
      id: "m2",
      usage: { input_tokens: 4, output_tokens: 3 },
    }),
    base({ type: "system", subtype: "turn_duration", durationMs: 1000 }),
  ]

  test("feeding the lines one at a time gives the same events and usage as all at once", () => {
    const whole = mapClaude(jsonl(...session), claudeState())
    const state = claudeState()
    const parts: ConversationEvent[] = []
    let last = whole.usage
    for (const record of session) {
      const step = mapClaude(`${JSON.stringify(record)}\n`, state)
      parts.push(...step.events)
      last = step.usage
    }
    expect(parts).toEqual(whole.events)
    expect(last).toEqual(whole.usage)
    expect(whole.usage).toMatchObject({ input: 7, output: 12, turns: 1 })
  })

  test("a damaged or foreign line is skipped, never thrown", () => {
    const text = [
      "not json at all",
      "[1,2,3]",
      "null",
      JSON.stringify({ type: "assistant", message: { content: "a string", usage: 5 } }),
      JSON.stringify({ type: "user", message: { content: [null, 4, { type: "tool_result" }] } }),
      JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "text" }, null, { type: "tool_use" }] },
      }),
      '{"type":"assistant","message":{"con',
      JSON.stringify(prompt("still works")),
    ].join("\n")
    const { events } = mapClaude(text, claudeState())
    expect(events).toMatchObject([{ kind: "user", text: "still works" }])
  })

  test("open calls are capped so a session of unanswered calls does not grow without bound", () => {
    const state = claudeState()
    const calls = Array.from({ length: 600 }, (_, i) =>
      assistantRecord([toolUse(`c${i}`, "Bash", { command: "sleep 1" })]),
    )
    mapClaude(jsonl(...calls), state)
    expect(Object.keys(state.calls).length).toBeLessThanOrEqual(400)
    expect(state.calls.c599).toBeDefined()
  })
})
