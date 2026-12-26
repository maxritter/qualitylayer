import { expect, test } from "bun:test"
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import { pickedAnswers } from "../../src/cli/commands/hook.ts"
import { nativeIntegrationFiles } from "../../src/core/install/native-integrations.ts"

// A runner started from an App session inherits its launch variable, which would silence the installed copy.
delete process.env.QUALITYLAYER_SESSION_HOOKS

type AskResult = {
  content: { text: string }[]
  details: { answers: Record<string, string[]> }
  isError?: boolean
}
type AskTool = {
  name: string
  execute(
    id: string,
    input: unknown,
    signal: undefined,
    update: undefined,
    ctx: unknown,
  ): Promise<AskResult>
}
type NativeHook = (event: unknown, ctx: unknown) => Promise<void>
type PickerView = { render(width: number): string[]; handleInput(key: string): void }
type PickerFactory = (
  tui: { requestRender(): void },
  theme: object,
  keys: object,
  done: (value: string[] | undefined) => void,
) => PickerView

test("Pi asks single, Other and multiple choices and forwards the completed result", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-pi-ask-"))
  try {
    const binary = join(root, "fixture-cli")
    const payload = join(root, "payload.json")
    const flushed = join(root, "native-result-flushed"),
      pickerDone = join(root, "picker-complete")
    writeFileSync(
      binary,
      `#!${process.execPath}\nimport {existsSync,writeFileSync} from 'node:fs';let text='';for await(const chunk of process.stdin)text+=chunk;if(process.argv[3]==='picker'){while(!existsSync(${JSON.stringify(flushed)}))await new Promise(r=>setTimeout(r,10));writeFileSync(${JSON.stringify(pickerDone)},'done')}writeFileSync(${JSON.stringify(payload)},text)\n`,
    )
    chmodSync(binary, 0o755)
    const stub = join(root, "typebox.mjs")
    writeFileSync(
      stub,
      'export const Type = new Proxy({}, {get: () => (...args) => ({args})}); const bytes={escape:"\\u001b",up:"\\u001b[A",down:"\\u001b[B",enter:"\\r",space:" "};export const matchesKey=(key,expected)=>key===bytes[expected];export const wrapTextWithAnsi=text=>[text]\n',
    )
    const files = nativeIntegrationFiles(binary, {
      agent: "pi",
      label: "Pi",
      skills: join(root, "skills"),
    })
    for (const file of files) {
      mkdirSync(dirname(file.path), { recursive: true })
      writeFileSync(
        file.path,
        file.text
          .replace('"typebox"', JSON.stringify(pathToFileURL(stub).href))
          .replace('"@earendil-works/pi-tui"', JSON.stringify(pathToFileURL(stub).href)),
      )
    }
    const entry = files.find((file) => file.path.endsWith("index.ts"))
    if (!entry) throw new Error("Missing Pi extension")
    const extension = (await import(pathToFileURL(entry.path).href)).default
    const tools = new Map<string, AskTool>(),
      hooks = new Map<string, NativeHook>()
    extension({
      registerTool: (tool: AskTool) => tools.set(tool.name, tool),
      on: (name: string, handler: NativeHook) => hooks.set(name, handler),
    })
    const ask = tools.get("ql_ask")
    expect(ask).toBeDefined()
    if (!ask) throw new Error("Missing Pi picker")
    const questions = [
      {
        id: "one",
        question: "Which scope?",
        options: [{ label: "Small", description: "Start here" }, { label: "Large" }],
      },
      { id: "other", question: "Which name?", options: [{ label: "Default" }] },
      {
        id: "many",
        question: "Which checks?",
        multi: true,
        options: [{ label: "Types" }, { label: "Tests" }],
      },
    ]
    const labels: string[][] = []
    const ctx = {
      cwd: root,
      hasUI: true,
      sessionManager: {
        getSessionId: () => "pi-ask",
        getSessionFile: () => join(root, "session.jsonl"),
      },
      ui: {
        select: async (_title: string, choices: string[]) => {
          labels.push(choices)
          return labels.length === 1 ? choices[0] : "Other"
        },
        input: async () => "My name",
        custom: async (factory: PickerFactory) =>
          new Promise<string[] | undefined>((resolve) => {
            const view = factory({ requestRender() {} }, {}, {}, resolve)
            expect(view.render(80).join("\n")).toContain("Which checks?")
            view.handleInput(" ")
            view.handleInput("\u001b[B")
            view.handleInput(" ")
            view.handleInput("\r")
          }),
      },
    }
    const result = await ask.execute("call-ask", { questions }, undefined, undefined, ctx)
    expect(labels[0]?.join(" ")).toContain("Start here")
    expect(result.details.answers).toEqual({
      one: ["Small"],
      other: ["My name"],
      many: ["Types", "Tests"],
    })
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual(result.details)
    await hooks.get("tool_call")?.(
      { toolName: "ql_ask", toolCallId: "call-ask", input: { questions } },
      ctx,
    )
    expect(await Bun.file(payload).json()).toMatchObject({
      tool_name: "ql_ask",
      tool_use_id: "call-ask",
      hook_event_name: "PreToolUse",
      tool_input: { questions },
    })
    await hooks.get("tool_execution_start")?.(
      { toolName: "ql_ask", toolCallId: "call-ask", args: { questions } },
      ctx,
    )
    await hooks.get("tool_execution_end")?.(
      { toolName: "ql_ask", toolCallId: "call-ask", result, isError: false },
      ctx,
    )
    const completed = await Bun.file(payload).json()
    expect(completed).toMatchObject({
      tool_use_id: "call-ask",
      tool_input: { questions },
      tool_response: result.details,
    })
    expect(pickedAnswers(completed)).toContainEqual({
      question: "Which checks?",
      answer: "Types, Tests",
      labels: ["Types", "Tests"],
    })
    expect(await Bun.file(pickerDone).exists()).toBe(false)
    writeFileSync(flushed, "native result now persisted")
    await hooks.get("session_shutdown")?.({}, ctx)
    expect(await Bun.file(pickerDone).exists()).toBe(true)
    const unavailable = await ask.execute("no-ui", { questions }, undefined, undefined, {
      hasUI: false,
    })
    expect(unavailable.isError).toBe(true)
    expect(unavailable.content[0]?.text).toContain("numbered choices")
    const cancelled = await ask.execute(
      "cancelled",
      { questions: [questions[0]] },
      undefined,
      undefined,
      { ...ctx, ui: { select: async () => undefined } },
    )
    expect(cancelled.isError).toBe(true)
    expect(cancelled.details.answers).toEqual({})
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

type Helper = {
  execute(
    id: string,
    input: { brief: string; model: string; effort: string },
    signal: AbortSignal,
    update: () => void,
    ctx: unknown,
  ): Promise<{ content: { text: string }[] }>
}

test("Pi helpers keep the selected argv, reject provider errors and report an interrupted child", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-pi-plugin-"))
  const saved = process.env.QL_FIXTURE_HELPER_MODE
  try {
    const binary = join(root, "fixture-cli")
    writeFileSync(
      binary,
      `#!${process.execPath}\nconst mode=process.env.QL_FIXTURE_HELPER_MODE;if(mode==='waiting'){process.on('SIGTERM',()=>process.exit(0));setTimeout(()=>process.exit(1),60000);console.log(JSON.stringify({type:'tool_execution_start',toolName:'read'}))}else{console.log(JSON.stringify({type:'message_end',message:{role:'assistant',stopReason:mode==='error'?'error':'stop',errorMessage:'FIXTURE_PROVIDER_ERROR',content:[{type:'text',text:process.argv.includes('openai-codex/gpt-6.1-sol')&&process.argv.includes('high')?'PI_HELPER_OK':'WRONG_ARGUMENTS'}]}}))}\n`,
    )
    chmodSync(binary, 0o755)
    const stub = join(root, "typebox.mjs")
    writeFileSync(stub, "export const Type = new Proxy({}, {get: () => (...args) => ({args})})\n")
    const files = nativeIntegrationFiles(binary, {
      agent: "pi",
      label: "Pi",
      skills: join(root, "skills"),
    })
    for (const file of files) {
      mkdirSync(dirname(file.path), { recursive: true })
      writeFileSync(
        file.path,
        file.text.replace('"typebox"', JSON.stringify(pathToFileURL(stub).href)),
      )
    }
    const entry = files.find((file) => file.path.endsWith("index.ts"))
    if (!entry) throw new Error("Missing Pi extension")
    const extension = (await import(pathToFileURL(entry.path).href)).default as (
      api: unknown,
    ) => void
    let helper: Helper | undefined
    extension({
      registerTool: (tool: Helper & { name: string }) => {
        if (tool.name === "ql_helper") helper = tool
      },
      on: () => {},
    })
    if (!helper) throw new Error("Missing Pi helper")
    const tool = helper as Helper
    const ctx = { cwd: root, sessionManager: { getSessionId: () => "fixture-parent" } }
    const input = {
      brief: "Complete fixture brief",
      model: "openai-codex/gpt-6.1-sol",
      effort: "high",
    }
    process.env.QL_FIXTURE_HELPER_MODE = "success"
    const result = await tool.execute("one", input, new AbortController().signal, () => {}, ctx)
    expect(result.content[0]?.text).toBe("PI_HELPER_OK")
    process.env.QL_FIXTURE_HELPER_MODE = "error"
    await expect(
      tool.execute("two", input, new AbortController().signal, () => {}, ctx),
    ).rejects.toThrow("FIXTURE_PROVIDER_ERROR")
    process.env.QL_FIXTURE_HELPER_MODE = "waiting"
    const signal = new AbortController()
    await expect(
      tool.execute("three", input, signal.signal, () => signal.abort(), ctx),
    ).rejects.toThrow("Helper interrupted")
  } finally {
    if (saved === undefined) delete process.env.QL_FIXTURE_HELPER_MODE
    else process.env.QL_FIXTURE_HELPER_MODE = saved
    rmSync(root, { recursive: true, force: true })
  }
})

/** The extension as installed or as a launch carries it, with a fixture binary that logs its arguments. */
async function loadPi(root: string, launch: boolean) {
  const log = join(root, `calls-${launch ? "launch" : "installed"}.log`)
  const binary = join(root, "fixture-cli")
  writeFileSync(
    binary,
    `#!${process.execPath}\nimport {appendFileSync} from 'node:fs';let text='';for await(const chunk of process.stdin)text+=chunk;appendFileSync(process.env.QL_FIXTURE_LOG,process.argv.slice(2).join(' ')+' ['+(process.env.QUALITYLAYER_SESSION_HOOKS??'unset')+']\\n');process.exit(0)\n`,
  )
  chmodSync(binary, 0o755)
  const stub = join(root, "typebox.mjs")
  writeFileSync(stub, "export const Type = new Proxy({}, {get: () => (...args) => ({args})})\n")
  const files = nativeIntegrationFiles(
    binary,
    { agent: "pi", label: "Pi", skills: join(root, launch ? "launch" : "installed", "skills") },
    { launch },
  )
  for (const file of files) {
    mkdirSync(dirname(file.path), { recursive: true })
    writeFileSync(
      file.path,
      file.text.replace('"typebox"', JSON.stringify(pathToFileURL(stub).href)),
    )
  }
  const entry = files.find((file) => file.path.endsWith("index.ts"))
  if (!entry) throw new Error("Missing Pi extension")
  const extension = (await import(pathToFileURL(entry.path).href)).default as (api: unknown) => void
  const registered: string[] = []
  const tools = new Map<string, { execute: (...args: unknown[]) => Promise<unknown> }>()
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>()
  process.env.QL_FIXTURE_LOG = log
  extension({
    registerTool: (tool: { name: string; execute: (...args: unknown[]) => Promise<unknown> }) => {
      registered.push(tool.name)
      tools.set(tool.name, tool)
    },
    on: (name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) =>
      handlers.set(name, handler),
  })
  const ctx = {
    cwd: root,
    sessionManager: { getSessionId: () => "pi-1", getSessionFile: () => join(root, "s.jsonl") },
  }
  return { log, registered, tools, handlers, ctx, text: files[0]?.text ?? "" }
}

test("Pi: the installed extension steps aside for a launch's copy, which reports with --launch", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-pi-launch-"))
  const saved = process.env.QUALITYLAYER_SESSION_HOOKS
  const typed = async (pi: Awaited<ReturnType<typeof loadPi>>) =>
    pi.handlers.get("input")?.(
      { text: "hello", source: "interactive" },
      { ...pi.ctx, isIdle: () => true },
    )
  try {
    delete process.env.QUALITYLAYER_SESSION_HOOKS
    // As installed, with no launch: it reports without the flag.
    const installed = await loadPi(root, false)
    expect(installed.registered).toContain("ql_ask")
    expect(installed.text).toContain("const LAUNCH: boolean = false")
    await typed(installed)
    expect(readFileSync(installed.log, "utf8").trim().split("\n")).toEqual(["hook prompt [unset]"])

    // A launch of another agent's name: the installed Pi extension keeps reporting.
    process.env.QUALITYLAYER_SESSION_HOOKS = "opencode"
    const other = await loadPi(root, false)
    expect(other.registered).toContain("ql_ask")

    // A Pi launch sets the variable: the installed copy registers and reports nothing.
    process.env.QUALITYLAYER_SESSION_HOOKS = "pi"
    const stood = await loadPi(root, false)
    expect(stood.registered).toEqual([])
    expect(stood.handlers.size).toBe(0)

    // The launch's copy does the work and calls every hook with --launch.
    const launched = await loadPi(root, true)
    expect(launched.text).toContain("const LAUNCH: boolean = true")
    expect(launched.registered).toContain("ql_ask")
    await typed(launched)
    expect(readFileSync(launched.log, "utf8").trim().split("\n")).toEqual([
      "hook prompt --launch [pi]",
    ])
  } finally {
    if (saved === undefined) delete process.env.QUALITYLAYER_SESSION_HOOKS
    else process.env.QUALITYLAYER_SESSION_HOOKS = saved
    delete process.env.QL_FIXTURE_LOG
    rmSync(root, { recursive: true, force: true })
  }
})

test("Pi: a helper session does not inherit the launch's variable", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-pi-helper-env-"))
  const saved = process.env.QUALITYLAYER_SESSION_HOOKS
  try {
    process.env.QUALITYLAYER_SESSION_HOOKS = "pi"
    const launched = await loadPi(root, true)
    const helper = launched.tools.get("ql_helper")
    if (!helper) throw new Error("Missing Pi helper")
    await helper.execute(
      "one",
      { brief: "Complete fixture brief" },
      undefined,
      () => {},
      launched.ctx,
    )
    const calls = readFileSync(launched.log, "utf8").trim().split("\n")
    expect(calls).toHaveLength(1)
    expect(calls[0]).toStartWith("native-helper pi ")
    // The helper is a Pi of its own: its installed extension reports, so the variable is not passed on.
    expect(calls[0]).toEndWith("[unset]")
  } finally {
    if (saved === undefined) delete process.env.QUALITYLAYER_SESSION_HOOKS
    else process.env.QUALITYLAYER_SESSION_HOOKS = saved
    delete process.env.QL_FIXTURE_LOG
    rmSync(root, { recursive: true, force: true })
  }
})
