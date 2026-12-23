import { existsSync } from "node:fs"
import { delimiter, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { BINARY_VARIABLES } from "../agents/binary.ts"
import { configDirEnvironment } from "../agents/config-dir.ts"
import { readConfig } from "../config.ts"
import { mergedPath } from "../login-path.ts"
import type { LoginProbeObservation } from "./launch-diagnostics.ts"

const IDENTITIES = new Set([
  "CLAUDE_CODE_SESSION_ID",
  "CODEX_THREAD_ID",
  "CODEX_SESSION_ID",
  "PI_SESSION_ID",
  "OPENCODE_SESSION_ID",
  "GROK_SESSION_ID",
  "GROK_HOOK_EVENT",
  "GROK_HOOK_NAME",
  "GROK_WORKSPACE_ROOT",
  "COPILOT_CLI",
  "COPILOT_PROJECT_DIR",
  "COPILOT_HOOK_DIR",
  "COPILOT_CLI_BINARY_VERSION",
  "COPILOT_SESSION_ID",
  "COPILOT_AGENT_SESSION_ID",
  "ANTIGRAVITY_CONVERSATION_ID",
  "CURSOR_PROJECT_DIR",
  "CURSOR_TRANSCRIPT_PATH",
  "CURSOR_PLUGIN_ROOT",
  "QUALITYLAYER_AGENT",
  "QUALITYLAYER_NATIVE_PID",
  "QUALITYLAYER_OPENCODE_MODEL",
  "QUALITYLAYER_OPENCODE_EFFORT",
  "QUALITYLAYER_OPENCODE_PERMISSION",
  "QUALITYLAYER_OPENCODE_AGENT",
  "QUALITYLAYER_PARENT_SESSION",
  "QUALITYLAYER_PEER_ORIGIN",
  "QUALITYLAYER_SESSION",
  // An App launch sets this for its own agent; a server started from one must not hand it on.
  "QUALITYLAYER_SESSION_HOOKS",
  "ITERM_SESSION_ID",
  "TERM_SESSION_ID",
  "WT_SESSION",
  "QUALITYLAYER_TASK",
  "QUALITYLAYER_RUN",
  "QUALITYLAYER_RUN_OWNER",
  "CLAUDECODE",
  // A parent Claude Code session's marker: inherited, it turns the launched session's transcript off.
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_BRIDGE_SESSION_ID",
  "CLAUDE_PID",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "TERM_PROGRAM",
  "TERM_PROGRAM_VERSION",
  "TMUX",
  "TMUX_PANE",
  "STY",
  "WINDOWID",
  "COLORFGBG",
  "LC_TERMINAL",
  "LC_TERMINAL_VERSION",
  "NO_COLOR",
  "FORCE_COLOR",
  "CLICOLOR",
  "CLICOLOR_FORCE",
])
const TERMINALS = /^(?:ZENTTY|ITERM|KITTY|GHOSTTY|WEZTERM|VSCODE)_/

export function scrubAgentEnvironment(
  inherited: Record<string, string | undefined>,
  target: { home: string; run: string; path: string },
  platform: string = process.platform,
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [rawName, value] of Object.entries(inherited)) {
    const name = platform === "win32" ? rawName.toUpperCase() : rawName
    if (value !== undefined && !IDENTITIES.has(name) && !TERMINALS.test(name)) env[name] = value
  }
  return {
    ...env,
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    PATH: target.path,
    QUALITYLAYER_HOME: target.home,
    QUALITYLAYER_RUN: target.run,
  }
}

type LoginPath = { path: string; outcome: LoginProbeObservation["outcome"] }
const loginProbes = new WeakMap<Ctx["env"], Promise<LoginPath>>()
async function probeLoginPath(ctx: Ctx, env: Record<string, string>): Promise<LoginPath> {
  if (process.platform === "win32") return { path: "", outcome: "not-applicable" }
  const shell = ctx.env.get("SHELL") || "/bin/sh"
  let child: Bun.Subprocess<"ignore", "pipe", "ignore">
  try {
    child = Bun.spawn([shell, "-lc", 'printf %s "$PATH"'], {
      cwd: ctx.env.cwd(),
      env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    })
  } catch {
    return { path: "", outcome: "spawn-failed" }
  }
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    child.kill("SIGKILL")
  }, 3000)
  try {
    const [printed, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
    const path = code === 0 ? printed.trim().split("\n").pop() || "" : ""
    return {
      path,
      outcome: timedOut ? "timed-out" : code !== 0 ? "failed" : path ? "success" : "empty",
    }
  } finally {
    clearTimeout(timer)
  }
}

/** The login probe is the server's only shell; the agent always starts as an argv array. */
export async function agentEnvironment(
  ctx: Ctx,
  run: string,
  inherited: Record<string, string | undefined> = process.env,
  observe?: (observation: LoginProbeObservation) => void,
): Promise<Record<string, string>> {
  const base = Object.fromEntries(Object.keys(inherited).map((name) => [name, ctx.env.get(name)]))
  for (const name of [
    "HOME",
    "PATH",
    "USERPROFILE",
    "SYSTEMROOT",
    "WINDIR",
    "COMSPEC",
    "TEMP",
    "TMP",
    "PATHEXT",
    "APPDATA",
    "LOCALAPPDATA",
    "SHELL",
    ...Object.values(BINARY_VARIABLES),
  ])
    base[name] = ctx.env.get(name)
  const scrubbed = scrubAgentEnvironment(base, {
    home: ctx.home,
    run,
    path: base.PATH ?? base.Path ?? "",
  })
  let path = loginProbes.get(ctx.env)
  if (!path) {
    // Share concurrent probes; a later launch must see profile fixes without a daemon restart.
    path = probeLoginPath(ctx, scrubbed).finally(() => loginProbes.delete(ctx.env))
    loginProbes.set(ctx.env, path)
  }
  const probed = await path
  let combined = mergedPath(probed.path, scrubbed.PATH ?? null)
  const localBin = scrubbed.HOME ? join(scrubbed.HOME, ".local", "bin") : null
  if (process.platform !== "win32" && localBin && existsSync(localBin))
    combined = mergedPath(combined, localBin)
  const entries = (value: string) =>
    Math.min(10_000, new Set(value.split(delimiter).filter(Boolean)).size)
  observe?.({
    outcome: probed.outcome,
    inheritedEntries: entries(scrubbed.PATH ?? ""),
    loginEntries: entries(probed.path),
    pathEntries: entries(combined),
  })
  const { agents } = await readConfig(ctx)
  const folders = configDirEnvironment({ get: (name) => scrubbed[name] }, agents)
  return { ...scrubbed, ...folders, PATH: combined }
}
