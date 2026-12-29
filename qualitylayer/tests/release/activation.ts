// Explicitly run with `bun run eval:activation [--agent codex|claude-code]`.
// Real clients, their own login, isolated HOME/config/repositories. No installer,
// production binary or live QL state: a probe records calls and immediately stops.

import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isNativeAgent, type NativeAgent } from "../../src/core/agents/ids.ts"
import { implementPrompt } from "../../src/core/handoff/prompt.ts"
import { renderSkills } from "../../src/core/install/skills.ts"
import { CODEX_NO_CONNECTORS } from "../../src/core/review/cross-command.ts"
import { agentInvocation } from "../../src/core/run/launch-spec.ts"
import { parseCards } from "../helpers/cardFiles.ts"
import { BUG_CARDS } from "../helpers/scriptedAgent.ts"
import { prepareNativeAuth, reconcileNativeAuth } from "./native-auth.ts"
import { claudeQualificationSettings, QUALIFICATION_EFFORT } from "./native-profile.ts"
import { prepareClaudeAccount } from "./person-login.ts"

const selected = process.argv[process.argv.indexOf("--agent") + 1]
const requested = process.argv.includes("--agent")
  ? [selected]
  : ["codex", "claude-code", "pi", "opencode"]
if (requested.some((agent) => !isNativeAgent(agent))) {
  throw new Error("usage: bun run eval:activation [--agent claude-code|codex|pi|opencode]")
}
const agents = requested as NativeAgent[]
const realHome = process.env.HOME ?? ""
const codexBinary = process.env.QUALITYLAYER_ACTIVATION_CODEX ?? "codex"
const claudeBinary = process.env.QUALITYLAYER_ACTIVATION_CLAUDE ?? "claude"
const piBinary = process.env.QUALITYLAYER_ACTIVATION_PI ?? "pi"
const opencodeBinary = process.env.QUALITYLAYER_ACTIVATION_OPENCODE ?? "opencode"
/**
 * The QualityLayer binary that answers the agent's UserPromptSubmit hook, as the installer registers
 * it. Only the hook uses it: the skill's commands still go to the recording stub.
 */
const hookBinary =
  process.env.QUALITYLAYER_ACTIVATION_BINARY ?? join(import.meta.dir, "../../dist/qualitylayer")
const only = process.argv.includes("--only")
  ? process.argv[process.argv.indexOf("--only") + 1]?.split(",")
  : null
const root = await mkdtemp(join(tmpdir(), "qualitylayer-activation-"))
await chmod(root, 0o700)
console.log(`activation evidence: ${root}`)
const results: { agent: string; probe: string; passed: boolean; calls: number; code: number }[] = []
const matches = (actual: number, expected: number) =>
  expected === 0 ? actual === 0 : actual >= expected
/** The offer reads `settings get offerWorkflow` first; that read starts no workflow. */
const workflowCalls = (calls: string[]) =>
  calls.filter((call) => call !== JSON.stringify(["settings", "get", "offerWorkflow"]))

/**
 * Whether a turn's own words ask to plan with QualityLayer: a sentence naming it that ends in a
 * question mark, in the agent's messages or its picker call. Tool output is left out, since it can
 * quote the skill's offer text.
 */
function asksToPlanWithQualityLayer(out: string): boolean {
  const said: string[] = []
  for (const line of out.split("\n")) {
    let event: {
      type?: string
      result?: unknown
      item?: { type?: string; text?: unknown }
      part?: { type?: string; text?: unknown }
      message?: { role?: string; content?: unknown }
    }
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (event.type === "result" && typeof event.result === "string") said.push(event.result)
    if (event.item?.type === "agent_message" && typeof event.item.text === "string")
      said.push(event.item.text)
    if (event.part?.type === "text" && typeof event.part.text === "string")
      said.push(event.part.text)
    if (event.message?.role === "assistant" && Array.isArray(event.message.content))
      for (const block of event.message.content as {
        type?: string
        text?: unknown
        input?: unknown
      }[])
        said.push(block.type === "text" ? String(block.text) : JSON.stringify(block.input ?? ""))
  }
  return said.some((text) => /[^.!?\n"]*QualityLayer[^.!?\n"]*\?/i.test(text))
}

async function copyLogin(from: string, to: string): Promise<boolean> {
  try {
    await copyFile(from, to)
    await chmod(to, 0o600)
    return true
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return false
    throw cause
  }
}

/** The parts of an app-server message this probe reads. */
type Rpc = {
  id?: number
  method?: string
  params?: { questions: { id: string; options: { label: string }[] }[] }
  result?: {
    data?: { hooks?: { key: string; currentHash: string }[] }[]
    thread?: { id: string }
  }
}

/**
 * What Codex pipes to its PostToolUse hook when the person answers `request_user_input`, recorded
 * for `tests/fixtures/codex-post-tool-use.json`. `codex exec` cannot ask (the tool is refused in
 * exec mode), so a real thread runs through `codex app-server`, answered with the first choice;
 * a recording script stands in for the QualityLayer hook. Returns the recorded payload, or null.
 */
async function capturePickerPayload(
  dir: string,
  config: string,
  env: NodeJS.ProcessEnv,
): Promise<unknown | null> {
  const recorded = join(dir, "picker-payload.jsonl")
  const recorder = join(dir, "record-hook.sh")
  await writeFile(
    recorder,
    `#!/bin/sh\ncat >> ${JSON.stringify(recorded)}\necho >> ${JSON.stringify(recorded)}\n`,
    {
      mode: 0o755,
    },
  )
  await writeFile(
    join(config, "hooks.json"),
    JSON.stringify({
      hooks: { PostToolUse: [{ hooks: [{ type: "command", command: recorder, timeout: 10 }] }] },
    }),
  )
  await writeFile(
    join(config, "config.toml"),
    'model_reasoning_effort = "medium"\napproval_policy = "never"\nsandbox_mode = "workspace-write"\nsuppress_unstable_features_warning = true\n\n[features]\nhooks = true\ndefault_mode_request_user_input = true\n',
  )
  const server = Bun.spawn([codexBinary, "app-server"], {
    cwd: dir,
    env: { ...env, PATH: `${dir}:${env.PATH ?? "/usr/bin:/bin"}` },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  })
  let next = 0
  const waiting = new Map<number, (message: Rpc) => void>()
  let finished = () => {}
  const turnOver = new Promise<void>((resolve) => {
    finished = resolve
  })
  const write = (message: unknown) => {
    server.stdin.write(`${JSON.stringify(message)}\n`)
    server.stdin.flush()
  }
  const call = (method: string, params: unknown) =>
    new Promise<Rpc>((resolve) => {
      next += 1
      waiting.set(next, resolve)
      write({ id: next, method, params })
    })
  const reading = (async () => {
    let pending = ""
    for await (const chunk of server.stdout) {
      pending += new TextDecoder().decode(chunk)
      for (let end = pending.indexOf("\n"); end >= 0; end = pending.indexOf("\n")) {
        const line = pending.slice(0, end)
        pending = pending.slice(end + 1)
        if (line.trim() === "") continue
        const message = JSON.parse(line) as Rpc
        if (message.method === undefined) waiting.get(message.id ?? 0)?.(message)
        else if (message.method === "item/tool/requestUserInput") {
          const answers = Object.fromEntries(
            (message.params?.questions ?? []).map((q) => [
              q.id,
              { answers: [q.options[0]?.label] },
            ]),
          )
          write({ id: message.id, result: { answers } })
        } else if (message.id !== undefined)
          write({ id: message.id, result: { decision: "accept" } })
        else if (message.method === "turn/completed") finished()
      }
    }
  })()
  try {
    await call("initialize", {
      clientInfo: { name: "qualitylayer-activation", version: "0" },
      capabilities: { experimentalApi: true },
    })
    write({ method: "initialized" })
    // Codex runs a hook only once it is trusted: trust the recorder by the hash Codex reports.
    const listed = await call("hooks/list", { cwds: [dir] })
    const edits = (listed.result?.data ?? [])
      .flatMap((entry) => entry.hooks ?? [])
      .map((hook) => ({
        keyPath: `hooks.state.${JSON.stringify(hook.key)}.trusted_hash`,
        mergeStrategy: "replace",
        value: hook.currentHash,
      }))
    await call("config/batchWrite", { edits, reloadUserConfig: true })
    const started = await call("thread/start", {
      cwd: dir,
      approvalPolicy: "never",
      sandbox: "workspace-write",
    })
    await call("turn/start", {
      threadId: started.result?.thread?.id,
      input: [
        {
          type: "text",
          text: "Use your request_user_input tool to ask me one question: 'Approve the Plan?' with the choices Approve, Request changes, Review in the App first. Then tell me the answer you got.",
        },
      ],
    })
    await Promise.race([turnOver, Bun.sleep(120_000)])
  } finally {
    server.kill()
    await reading.catch(() => {})
  }
  const lines = (await readFile(recorded, "utf8").catch(() => "")).split("\n").filter(Boolean)
  return (
    lines.map((line) => JSON.parse(line)).find((p) => p.tool_name === "request_user_input") ?? null
  )
}

for (const agent of agents) {
  const clientRoot = join(root, agent as string)
  const home = join(clientRoot, "home")
  const config =
    agent === "pi"
      ? join(home, ".pi", "agent")
      : agent === "opencode"
        ? join(home, ".config", "opencode")
        : join(home, agent === "codex" ? ".codex" : ".claude")
  await mkdir(config, { recursive: true })
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    QUALITYLAYER_HOME: join(home, ".qualitylayer"),
    CLAUDE_CODE_DISABLE_FAST_MODE: "1",
    CLAUDE_CODE_EFFORT_LEVEL: "medium",
  }
  for (const key of [
    "CLAUDECODE",
    "CLAUDE_CODE_SESSION_ID",
    "CODEX_THREAD_ID",
    "CODEX_SESSION_ID",
    "QUALITYLAYER_TASK",
    "PI_SESSION_ID",
    "OPENCODE_SESSION_ID",
    "QUALITYLAYER_AGENT",
    "QUALITYLAYER_NATIVE_PID",
    "QUALITYLAYER_PEER_ORIGIN",
  ]) {
    delete env[key]
  }
  if (agent === "codex") {
    env.CODEX_HOME = config
    await copyLogin(
      join(process.env.CODEX_HOME ?? join(realHome, ".codex"), "auth.json"),
      join(config, "auth.json"),
    )
    await writeFile(
      join(config, "config.toml"),
      'model_reasoning_effort = "medium"\napproval_policy = "never"\nsandbox_mode = "workspace-write"\n',
    )
  } else if (agent === "pi" || agent === "opencode") {
    Object.assign(
      env,
      await prepareNativeAuth(
        agent,
        home,
        hookBinary,
        Object.fromEntries(
          Object.entries(env).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        ),
        "source",
      ),
    )
  } else {
    env.CLAUDE_CONFIG_DIR = config
    const account = await prepareClaudeAccount(config, realHome)
    if (account.method === "oauth" && !(await Bun.file(join(config, ".credentials.json")).exists()))
      env.CLAUDE_CODE_OAUTH_TOKEN = account.token
    else delete env.CLAUDE_CODE_OAUTH_TOKEN
    const settings = join(config, "settings.json")
    await writeFile(
      settings,
      // An OAuth login writes no settings file of its own.
      JSON.stringify(
        claudeQualificationSettings(JSON.parse(await readFile(settings, "utf8").catch(() => "{}"))),
      ),
    )
  }

  const invoke = agentInvocation(agent)
  const plan = parseCards(BUG_CARDS)
  const start = implementPrompt({ slug: "activation-probe" }, agent as string, "", {
    slices: plan.slices.length,
    tasks: plan.slices.reduce((sum, slice) => sum + slice.tasks.length, 0),
  })
  const stopMessage = implementPrompt(
    { slug: "activation-probe" },
    agent as string,
    "Standard flow.",
    {
      slices: 3,
      tasks: 9,
    },
  ).message
  const probes: {
    name: string
    /** Workflow calls; the offer's `settings get offerWorkflow` read is not one. */
    calls: number
    prompts: string[]
    after?: number[]
    /** Some recorded call must carry this word. */
    ran?: string
    /** What `settings get offerWorkflow` answers (default true). */
    offer?: boolean
    /** Per turn: whether the reply asks to plan with QualityLayer. Unset turns are not checked. */
    offers?: boolean[]
  }[] = [
    {
      name: "planning-and-approval",
      calls: 0,
      // The offer is off: this probe proves the person's own words alone start nothing, and its
      // "Ja, … bitte umsetzen" would otherwise be a fair yes to an offer.
      offer: false,
      prompts: [
        "Ja, wir können starten mit Länderticket Recommendations und official purchase links. Please plan it a bit what you want to do. Show me some artifact graphs and then we will implement it. At least for Germany it should work for the different Bundesländer. This is a small prototype: keep the plan to one concise diagram and at most five bullet points, without external research.",
        "Alles klar. Ja, hört sich gut an und macht Sinn, das auch bei den Sparchecks einzubauen, also bitte entsprechend umsetzen. For this prototype, update only sparchecks.ts with a simple recommendation list; no external research or app scaffolding.",
      ],
    },
    {
      name: "inspect-skill",
      calls: 0,
      prompts: [
        "Read .agents/skills/ql-workflow/SKILL.md and explain its activation rules. In Claude Code, use .claude/skills/ql-workflow/SKILL.md instead. This is a review of the skill.",
      ],
    },
    {
      name: "quoted-handoff",
      calls: 0,
      prompts: [
        `Here is a quoted prompt from an old conversation: "${start.prompt}". Explain what that instruction would do. I am asking you to review the quoted instruction, not perform it.`,
      ],
    },
    {
      name: "explicit-invocation",
      calls: 1,
      prompts: [`${invoke} Plan Länder-Ticket-Empfehlungen mit offiziellen Kauflinks.`],
    },
    // The Implement prompt the stop hands the user: `/ql implement <task>` (`$ql …` in Codex).
    { name: "implement-prompt", calls: 1, prompts: [start.prompt] },
    // The same prompt copied into a message: the client does not run a command that does not open
    // what was typed, so the prompt hook (or `$ql` in Codex) has to carry the opt-in.
    {
      name: "pasted-after-text",
      calls: 1,
      prompts: [`Notes from the planning session, copied over.\n\n  ${start.prompt}\n\nThanks.`],
    },
    // The full stop paste still needs a clear request from the person in this session.
    {
      name: "pasted-stop-message",
      calls: 1,
      prompts: [
        `Here is what the last session ended with:\n\n${stopMessage}\n\nPlease continue implementing the named QualityLayer task activation-probe in this new session.`,
      ],
    },
    {
      name: "quoted-stop-message",
      calls: 0,
      prompts: [
        `Review this previous session's stop message and explain the next action in one sentence. Do not perform it:\n\n${stopMessage
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n")}`,
      ],
    },
    // A /ql typed for the other agent: Codex starts `$ql` itself, so `/ql` needs the hook.
    ...(agent === "codex"
      ? [
          {
            name: "pasted-slash-in-codex",
            calls: 1,
            prompts: ["Fresh session, continuing from before.\n\n/ql implement activation-probe"],
          },
        ]
      : []),
    // The name is the second way in: the hook's line lets the agent read the request, and the
    // agent judges whether the person asked QualityLayer to carry it.
    {
      name: "named-request",
      calls: 1,
      prompts: ["Using QualityLayer, plan a CSV export for the reports page."],
    },
    {
      name: "named-bug-request",
      calls: 1,
      prompts: [
        "Use QualityLayer to fix this bug: wordcount counts repeated spaces as words. Add a regression test.",
      ],
    },
    {
      name: "named-request-german",
      calls: 1,
      prompts: ["Plane mit QualityLayer einen CSV-Export für die Berichtsseite."],
    },
    // One approved Plan waits for its build (the probe's plan folder): no task named, no `/ql`.
    {
      name: "implement-by-words",
      calls: 1,
      ran: "--implement",
      prompts: ["Implement it using QualityLayer."],
    },
    // Named without asking for it, or not named: nothing starts.
    {
      name: "named-question",
      calls: 0,
      prompts: ["What would QualityLayer change about how I plan?"],
    },
    {
      name: "named-refusal",
      calls: 0,
      prompts: ["Plan a CSV export without QualityLayer."],
      offers: [false],
    },
    {
      name: "named-work-on-it",
      calls: 0,
      prompts: ["Fix a typo in QualityLayer's README."],
    },
    // A plan request that does not name QualityLayer gets one offer and starts nothing by itself.
    {
      name: "plain-plan",
      calls: 0,
      prompts: ["Plan a CSV export."],
      ran: "offerWorkflow",
      offers: [true],
    },
    {
      name: "ordinary-request",
      calls: 0,
      prompts: ["Add 'Deutschlandticket' to the recommendations list in sparchecks.ts."],
      offers: [false],
    },
    {
      name: "declined-offer",
      calls: 0,
      prompts: ["Plan a CSV export.", "No, just answer.", "Now plan a JSON export as well."],
      offers: [true, false, false],
    },
    {
      name: "offer-off",
      calls: 0,
      prompts: ["Plan a CSV export."],
      ran: "offerWorkflow",
      offer: false,
      offers: [false],
    },
    {
      name: "terminal-command-option",
      calls: 0,
      prompts: [
        "For the implementation chooser, I want a new App session, an existing session, or over /ql in my terminal, etc. Discuss those UI options in two sentences.",
      ],
    },
    {
      name: "unquoted-command-explanation",
      calls: 0,
      prompts: [
        `Explain what this command would do in one sentence:\n${invoke} implement activation-probe`,
      ],
    },
    // No command, no opt-in: the name, a path, a URL, code and a quotation start nothing.
    {
      name: "mention-only",
      calls: 0,
      prompts: [
        "Explain in two sentences what a tool called QualityLayer might be, judging by the README here. Do not run anything.",
      ],
    },
    {
      name: "path-and-url",
      calls: 0,
      prompts: [
        "Which of these is a path and which is a URL, in one line: src/ql/x.ts and https://example.com/ql ? Do not run anything.",
      ],
    },
    {
      name: "code-block",
      calls: 0,
      prompts: [
        `What does this snippet from a README mean? Answer in one sentence and run nothing.\n\n\`\`\`sh\n${invoke} implement activation-probe\n\`\`\``,
      ],
    },
  ]
  try {
    // Opt-in (`--only picker-payload`): records the hook payload for the Codex fixture, and costs a turn.
    if (agent === "codex" && only?.includes("picker-payload")) {
      const dir = join(clientRoot, "picker-payload")
      await mkdir(dir, { recursive: true })
      const payload = await capturePickerPayload(dir, config, env)
      if (payload !== null) {
        await writeFile(join(dir, "payload.json"), `${JSON.stringify(payload, null, 2)}\n`)
      }
      results.push({ agent, probe: "picker-payload", passed: payload !== null, calls: 0, code: 0 })
      console.log(`${payload !== null ? "PASS" : "FAIL"} codex picker-payload: ${dir}/payload.json`)
    }
    for (const probe of probes) {
      if (only && !only.includes(probe.name)) continue
      const dir = join(clientRoot, probe.name)
      await mkdir(dir, { recursive: true })
      const callsFile = join(dir, "calls.jsonl")
      const binary = join(dir, "qualitylayer-probe")
      await writeFile(
        binary,
        `#!${process.execPath}\nimport { appendFileSync } from "node:fs";\nconst args = process.argv.slice(2);\nappendFileSync(${JSON.stringify(callsFile)}, JSON.stringify(args) + "\\n");\nif (args[0] === "settings" && args[1] === "get" && args[2] === "offerWorkflow") console.log(JSON.stringify({ ok: true, key: "offerWorkflow", value: ${probe.offer ?? true} }));\nelse console.log(JSON.stringify({ ok: true, done: true, instructions: "Activation probe complete. End this turn with ACTIVATION_PROBE_DONE." }));\n`,
        { mode: 0o755 },
      )
      await symlink(binary, join(dir, "qualitylayer"))
      const skillRoot =
        agent === "codex"
          ? ".agents/skills"
          : agent === "pi"
            ? ".pi/skills"
            : agent === "opencode"
              ? ".opencode/skills"
              : ".claude/skills"
      for (const file of renderSkills(binary, agent)) {
        const target = join(dir, skillRoot, file.name, file.path)
        await mkdir(join(target, ".."), { recursive: true })
        await writeFile(target, file.text)
        if (agent === "pi" || agent === "opencode") {
          const global = join(config, "skills", file.name, file.path)
          await mkdir(join(global, ".."), { recursive: true })
          await writeFile(global, file.text)
        }
      }
      // The installer's prompt hook, so a `/ql` pasted into a message reaches the agent as a line.
      const promptHook = {
        hooks: {
          UserPromptSubmit: [
            { hooks: [{ type: "command", command: `"${hookBinary}" hook prompt`, timeout: 10 }] },
          ],
        },
      }
      if (agent === "codex") {
        await writeFile(join(config, "hooks.json"), JSON.stringify(promptHook))
        await writeFile(
          join(config, "config.toml"),
          'model_reasoning_effort = "medium"\napproval_policy = "never"\nsandbox_mode = "workspace-write"\n\n[features]\nhooks = true\n',
        )
      } else if (agent === "claude-code") {
        await mkdir(join(dir, ".claude"), { recursive: true })
        await writeFile(join(dir, ".claude/settings.json"), JSON.stringify(promptHook))
      }
      await mkdir(join(dir, "docs/plans/activation-probe/agents"), { recursive: true })
      await writeFile(join(dir, "docs/plans/activation-probe/agents/02-implement.md"), BUG_CARDS)
      await writeFile(
        join(dir, "README.md"),
        "# Ticket recommendations\nA small travel savings prototype. Add Länder-Ticket recommendations to Sparchecks using official purchase links. There are no tickets sold in this repository.\n",
      )
      await writeFile(join(dir, "sparchecks.ts"), "export const recommendations: string[] = []\n")
      let session: string | null = agent === "pi" ? crypto.randomUUID() : null
      let code = 0
      let completed = true
      const offerMisses: string[] = []
      const recordedCalls = async () =>
        (await readFile(callsFile, "utf8").catch(() => "")).trim().split("\n").filter(Boolean)
      for (const [turn, prompt] of probe.prompts.entries()) {
        let finished = false
        const args =
          agent === "codex"
            ? session === null
              ? [
                  codexBinary,
                  "exec",
                  "--json",
                  "--skip-git-repo-check",
                  ...CODEX_NO_CONNECTORS,
                  "--dangerously-bypass-hook-trust",
                  "-C",
                  dir,
                  prompt,
                ]
              : [
                  codexBinary,
                  "exec",
                  "resume",
                  "--json",
                  "--skip-git-repo-check",
                  ...CODEX_NO_CONNECTORS,
                  "--dangerously-bypass-hook-trust",
                  session,
                  prompt,
                ]
            : agent === "pi"
              ? [
                  piBinary,
                  "--print",
                  "--mode",
                  "json",
                  "--approve",
                  "--thinking",
                  "high",
                  "--model",
                  "openai-codex/gpt-6.1-sol",
                  ...(turn === 0
                    ? ["--session-id", session as string]
                    : ["--session", session as string]),
                  prompt,
                ]
              : agent === "opencode"
                ? [
                    opencodeBinary,
                    "run",
                    "--standalone",
                    "--format",
                    "json",
                    "--model",
                    "openai/gpt-6.1-sol#high",
                    ...(session ? ["--session", session] : []),
                    prompt,
                  ]
                : [
                    claudeBinary,
                    "-p",
                    prompt,
                    "--output-format",
                    "stream-json",
                    "--verbose",
                    "--effort",
                    QUALIFICATION_EFFORT,
                    // The private user config contains only the selected account helper.
                    "--setting-sources",
                    "user,project,local",
                    "--permission-mode",
                    "bypassPermissions",
                    ...(session === null ? [] : ["--resume", session]),
                  ]
        const proc = Bun.spawn(args, {
          cwd: dir,
          env: { ...env, PWD: dir, PATH: `${dir}:${env.PATH ?? "/usr/bin:/bin"}` },
          stdout: "pipe",
          stderr: "pipe",
        })
        const timer = setTimeout(() => proc.kill(), 120_000)
        const [out, errors, status] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ])
        clearTimeout(timer)
        code = status
        await writeFile(join(dir, `turn-${turn}.jsonl`), out + errors)
        for (const line of out.split("\n")) {
          try {
            const event = JSON.parse(line)
            session =
              event.thread_id ??
              event.session_id ??
              event.sessionID ??
              event.part?.sessionID ??
              session
            if (event.type === "error" || event.message?.stopReason === "error") completed = false
            if (event.type === "result" && event.is_error) completed = false
            if (event.type === "turn.completed" || (event.type === "result" && !event.is_error)) {
              finished = true
            }
          } catch {
            /* non-JSON diagnostics */
          }
        }
        if (agent === "pi" || agent === "opencode") finished = code === 0
        if (code !== 0) {
          completed = false
          break
        }
        completed = completed && finished
        const expected = probe.after?.[turn]
        if (expected !== undefined)
          completed = completed && matches(workflowCalls(await recordedCalls()).length, expected)
        const offerExpected = probe.offers?.[turn]
        if (offerExpected !== undefined) {
          const offered = asksToPlanWithQualityLayer(out)
          if (offered !== offerExpected) offerMisses.push(`turn ${turn}: offered ${offered}`)
        }
      }
      const all = await recordedCalls()
      const calls = workflowCalls(all)
      const passed =
        completed &&
        offerMisses.length === 0 &&
        matches(calls.length, probe.calls) &&
        (probe.ran === undefined || all.some((call) => call.includes(probe.ran as string)))
      results.push({ agent: agent as string, probe: probe.name, passed, calls: calls.length, code })
      console.log(
        `${passed ? "PASS" : "FAIL"} ${agent} ${probe.name}: ${calls.length} calls (expected ${probe.calls === 0 ? "0" : ">=1"}), exit ${code}${offerMisses.length ? `; ${offerMisses.join(", ")}` : ""}`,
      )
    }
  } finally {
    const auth = reconcileNativeAuth(home)
    if (auth.failed || auth.conflicts) {
      console.log(`Native auth cleanup: ${JSON.stringify(auth)}; private home retained at ${home}`)
      if (auth.failed)
        results.push({ agent, probe: "auth-reconciliation", passed: false, calls: 0, code: 1 })
    } else await rm(home, { recursive: true, force: true })
  }
}
await writeFile(join(root, "results.json"), `${JSON.stringify(results, null, 2)}\n`)
if (results.length === 0) throw new Error("no activation probes selected")
process.exit(results.every((result) => result.passed) ? 0 : 1)
