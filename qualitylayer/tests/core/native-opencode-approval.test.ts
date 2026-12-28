// OpenCode's plugin and the Conversation view: a permission OpenCode asks about is handed to
// `qualitylayer hook approve --agent opencode`, and the person's answer goes back through the v2
// permission API (once, always for the session, reject with a reason). An answer given in OpenCode itself
// stops the wait. The plugin runs against a stand-in OpenCode context and a stand-in binary.

import { expect, test } from "bun:test"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import { nativeIntegrationFiles } from "../../src/core/install/native-integrations.ts"

// A runner started from an App session inherits its launch variable, which would silence the installed plugin.
delete process.env.QUALITYLAYER_SESSION_HOOKS

type Reply = { sessionID: string; requestID: string; decision: string; message?: string }
type Call = {
  args: string[]
  env: string
  payload: { session_id: string; tool_name: string; [key: string]: unknown }
}
type Asked = {
  id: string
  sessionID: string
  action: string
  resources: string[]
  save?: string[]
  metadata?: Record<string, unknown>
  source?: { type: string; id: string }
}

test("the plugin text asks the binary on permission.asked and stops on permission.replied", () => {
  const files = nativeIntegrationFiles("/bin/qualitylayer", {
    agent: "opencode",
    label: "OpenCode",
    skills: "/skills",
  })
  const plugin = files.find((file) => file.path.endsWith("index.ts"))?.text ?? ""
  expect(plugin).toContain('"hook", "approve", "--agent", "opencode"')
  expect(plugin).toContain('"permission.asked"')
  expect(plugin).toContain('"permission.replied"')
  expect(plugin).toContain("ctx.permission.reply(")
  // The asking runs beside OpenCode's own prompt: it is never awaited by the event loop.
  expect(plugin).toContain("void askView(event.data)")
})

test("allow for the session is OpenCode's own scoped rule for the asked permission and nothing broader", () => {
  const files = nativeIntegrationFiles("/bin/qualitylayer", {
    agent: "opencode",
    label: "OpenCode",
    skills: "/skills",
  })
  const plugin = files.find((file) => file.path.endsWith("index.ts"))?.text ?? ""
  // The only remembering is the reply "always", chosen by the session scope alone, and it names the
  // request it answers; no rule, mode or directory from the binary's output is passed on.
  expect(plugin.match(/"always"/g)).toHaveLength(1)
  expect(plugin).toContain('decision.scope === "session" ? "always" : "once"')
  expect(plugin).toContain("sessionID: request.sessionID, requestID: request.id")
  expect(plugin).not.toContain("updatedPermissions")
  expect(plugin).not.toContain("setMode")
  expect(plugin).not.toContain("addDirectories")
})

test("a permission answered in the Conversation view is replied through OpenCode's permission API", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-opencode-approval-"))
  let dispose: (() => Promise<void>) | undefined
  try {
    // The stand-in binary: records what the plugin sends, answers by the tool named, and for a
    // webfetch waits like a hook that nobody answers, noting when it is stopped.
    const binary = join(root, "fixture-cli")
    writeFileSync(
      binary,
      `#!${process.execPath}
import {appendFileSync, writeFileSync} from 'node:fs'
if (process.argv[2] !== 'hook' || process.argv[3] !== 'approve') process.exit(0)
// Listen before the call is recorded: the test stops the binary as soon as it sees the record.
process.on('SIGTERM', () => { writeFileSync(${JSON.stringify(join(root, "stopped"))}, 'yes'); process.exit(143) })
let text = ''
for await (const chunk of process.stdin) text += chunk
const payload = JSON.parse(text)
appendFileSync(${JSON.stringify(join(root, "asked.jsonl"))}, JSON.stringify({ args: process.argv.slice(2), env: process.env.OPENCODE_SESSION_ID, payload }) + '\\n')
const tool = payload.tool_name
if (tool === 'bash') console.log(JSON.stringify({ behavior: 'allow', scope: 'session' }))
if (tool === 'glob') console.log(JSON.stringify({ behavior: 'allow', scope: 'once' }))
if (tool === 'edit') console.log(JSON.stringify({ behavior: 'deny', message: 'No edits' }))
if (tool === 'webfetch') {
  setInterval(() => {}, 1000)
  await new Promise(() => {})
}
process.exit(0)
`,
    )
    chmodSync(binary, 0o755)
    const stub = join(root, "plugin.mjs")
    writeFileSync(stub, "export const Plugin = { define: value => value }\n")
    const files = nativeIntegrationFiles(binary, {
      agent: "opencode",
      label: "OpenCode",
      skills: join(root, "skills"),
    })
    for (const file of files) {
      mkdirSync(dirname(file.path), { recursive: true })
      writeFileSync(
        file.path,
        file.text.replace('"@opencode/plugin"', JSON.stringify(pathToFileURL(stub).href)),
      )
    }
    const entry = files.find((file) => file.path.endsWith("index.ts"))
    if (!entry) throw new Error("Missing native plugin")
    const plugin = (await import(pathToFileURL(entry.path).href)).default as {
      setup(ctx: unknown): Promise<() => Promise<void>>
    }

    // OpenCode's event stream, fed by the test.
    const queue: unknown[] = []
    let wake = () => {}
    const emit = (event: unknown) => {
      queue.push(event)
      wake()
    }
    const replies: Reply[] = []
    const sessions: Record<string, { id: string; parentID?: string }> = {
      ses_lead: { id: "ses_lead" },
      ses_child: { id: "ses_child", parentID: "ses_lead" },
    }
    dispose = await plugin.setup({
      location: { directory: root },
      tool: { transform: async () => {}, hook: async () => {} },
      shell: { hook: async () => {} },
      permission: {
        hook: async () => {},
        reply: async (reply: Reply) => {
          replies.push(reply)
        },
      },
      event: {
        subscribe: async function* ({ signal }: { signal: AbortSignal }) {
          while (!signal.aborted) {
            if (queue.length === 0)
              await new Promise<void>((resolve) => {
                wake = resolve
                signal.addEventListener("abort", () => resolve(), { once: true })
              })
            while (queue.length > 0) yield queue.shift()
          }
        },
      },
      session: {
        hook: async () => {},
        get: async ({ sessionID }: { sessionID: string }) => sessions[sessionID],
      },
    })
    const ask = (request: Asked) => emit({ type: "permission.asked", data: request })
    const waitFor = async (done: () => boolean) => {
      const until = Date.now() + 45_000 // only a hang reaches it, inside the runner's 60 s
      while (!done() && Date.now() < until) await Bun.sleep(25)
      expect(done()).toBe(true)
    }
    const calls = () =>
      existsSync(join(root, "asked.jsonl"))
        ? readFileSync(join(root, "asked.jsonl"), "utf8")
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line) as Call)
        : []

    // Allow for the session: OpenCode's "always".
    ask({
      id: "per_bash",
      sessionID: "ses_lead",
      action: "bash",
      resources: ["git push *"],
      save: ["git push *"],
      metadata: { description: "Push" },
      source: { type: "tool", id: "call_1" },
    })
    await waitFor(() => replies.length === 1)
    expect(replies[0]).toEqual({ sessionID: "ses_lead", requestID: "per_bash", decision: "always" })
    expect(calls()[0]).toMatchObject({
      args: ["hook", "approve", "--agent", "opencode"],
      env: "ses_lead",
      payload: {
        session_id: "ses_lead",
        hook_event_name: "PermissionRequest",
        tool_name: "bash",
        tool_use_id: "call_1",
        tool_input: { resources: ["git push *"], description: "Push" },
        save: ["git push *"],
      },
    })

    // Allow once.
    ask({ id: "per_glob", sessionID: "ses_lead", action: "glob", resources: ["**/*.ts"] })
    await waitFor(() => replies.length === 2)
    expect(replies[1]).toEqual({ sessionID: "ses_lead", requestID: "per_glob", decision: "once" })

    // A subagent's request is filed under the session the person views, and answered in its own.
    ask({ id: "per_edit", sessionID: "ses_child", action: "edit", resources: ["src/a.ts"] })
    await waitFor(() => replies.length === 3)
    expect(replies[2]).toEqual({
      sessionID: "ses_child",
      requestID: "per_edit",
      decision: "reject",
      message: "No edits",
    })
    expect(calls().find((row) => row.payload.tool_name === "edit")?.payload.session_id).toBe(
      "ses_lead",
    )

    // No answer from the view (nobody looks at the session): OpenCode's own prompt stays in charge.
    ask({ id: "per_read", sessionID: "ses_lead", action: "read", resources: ["README.md"] })
    await waitFor(() => calls().some((row) => row.payload.tool_name === "read"))
    await Bun.sleep(300)
    expect(replies).toHaveLength(3)

    // Answered in OpenCode first: the waiting binary is stopped and nothing is replied.
    ask({
      id: "per_web",
      sessionID: "ses_lead",
      action: "webfetch",
      resources: ["https://example.com"],
    })
    await waitFor(() => calls().some((row) => row.payload.tool_name === "webfetch"))
    emit({ type: "permission.replied", data: { requestID: "per_web", reply: "once" } })
    await waitFor(() => existsSync(join(root, "stopped")))
    await Bun.sleep(200)
    expect(replies).toHaveLength(3)

    // The event loop was never held: a later request is still served.
    ask({ id: "per_again", sessionID: "ses_lead", action: "bash", resources: ["ls"] })
    await waitFor(() => replies.length === 4)
    expect(replies[3]).toMatchObject({ requestID: "per_again", decision: "always" })
  } finally {
    await dispose?.()
    rmSync(root, { recursive: true, force: true })
  }
})
