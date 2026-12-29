// How each agent is started for a round: in its maker's own sandbox, without network, connectors or the
// person's settings, with the home closed and one folder to write in. round-agent-probe.ts tries each
// installed version of it before a round trusts it; the reasons here were all seen in real runs.

import { mkdir, readdir, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, sep } from "node:path"
import { rootCertificates } from "node:tls"
import type { Ctx } from "../../ctx.ts"
import { configDirEnvironment, configDirVariable } from "../agents/config-dir.ts"
import type { NativeAgent } from "../agents/ids.ts"
import { readConfig } from "../config.ts"
import type { EffortChoice } from "../config-values.ts"
import { homeVariable } from "../platform.ts"
import { CODEX_NO_CONNECTORS } from "../review/cross-command.ts"
import { shellQuote } from "../shell.ts"
import { buildScrubbedCheckEnv } from "./check-environment.ts"
import type { RoundFolders } from "./round-contract.ts"
import { packagesIn } from "./round-copy.ts"

const ROUND_AGENTS = ["claude-code", "codex", "antigravity"] as const
export type RoundAgent = (typeof ROUND_AGENTS)[number]
export const isRoundAgent = (agent: NativeAgent | null): agent is RoundAgent =>
  ROUND_AGENTS.some((each) => each === agent)

export type RoundTask = {
  agent: RoundAgent
  model: string
  effort: EffortChoice
  checkoutRoot: string
  folders: RoundFolders
  read: readonly string[]
}

/** Every path as the system resolves it: a sandbox compares nothing else. */
type Places = {
  /** The agent's folder, the only one it writes in. */
  own: string
  /** The folder around it, for what QualityLayer hands the agent's program; its commands never see it. */
  beside: string
  tmp: string
  answers: string
  open: string[]
  closed: string[]
}
export type RoundCommand = {
  binary: string
  args: string[]
  cwd: string
  env: Record<string, string>
}
type Start = { args: string[]; env?: Record<string, string> }

const linux = process.platform === "linux"
const real = (path: string): Promise<string | null> => realpath(path).catch(() => null)
const present = async (paths: readonly string[]): Promise<string[]> => {
  const found = (await Promise.all(paths.map(real))).filter((path) => path !== null)
  return [...new Set(found)]
}
const holds = (folder: string, path: string): boolean =>
  path === folder || path.startsWith(folder === sep ? sep : `${folder}${sep}`)

/** The folder variable of the agent itself, so it finds its own sign-in where the person moved it. */
async function ownFolder(ctx: Ctx, agent: RoundAgent): Promise<Record<string, string>> {
  const name = configDirVariable(agent)
  if (name === null) return {}
  const folder =
    ctx.env.get(name) || configDirEnvironment(ctx.env, (await readConfig(ctx)).agents)[name]
  return folder ? { [name]: folder } : {}
}

async function placesOf(ctx: Ctx, task: RoundTask, folder: string[]): Promise<Places> {
  const { folders, checkoutRoot, read } = task
  const home = homeVariable(ctx.env) ?? ""
  const own = await realpath(folders.agent)
  const tools = read.map((path) => path.replace(/^~(?=\/)/, home))
  const packages = await packagesIn(ctx, checkoutRoot)
  const open = await present([...packages, folders.answers, ...tools])
  const shared = linux ? ["/home", "/root"] : ["/Users", "/Volumes", dirname(tmpdir())]
  const persons = [home, ctx.home, checkoutRoot, (await ctx.git.commonDir(checkoutRoot)) ?? home]
  const found = await present([...persons, ...folder, ...shared, tmpdir(), "/tmp"])
  const closed = found.filter((path) => path !== sep)
  const wide = open.find((path) => holds(path, home) || holds(path, ctx.home))
  if (wide) throw new Error(`${wide} holds the home folder, which stays closed in a round.`)
  return {
    own,
    beside: dirname(own),
    tmp: join(own, "tmp"),
    answers: await realpath(folders.answers),
    open,
    closed,
  }
}

/** What QualityLayer put in the agent's folder: its command, the requests, and the copies (round-copy.ts). */
const HANDED = /^(?:round|requests|repository|.+-\d+-[0-9a-f]{8})$/

/**
 * Empties the agent's folder but for that. Antigravity runs a hook or a server named in `.agents` outside
 * its sandbox at the next start, so nothing one agent leaves may be read as settings by the one after it.
 */
async function clearFolder({ own, tmp }: Places): Promise<void> {
  for (const name of await readdir(own))
    if (!HANDED.test(name)) await rm(join(own, name), { recursive: true, force: true })
  await mkdir(tmp, { mode: 0o700 })
}

/** A flag with the person's choice; an empty one leaves it to the agent. */
const flag = (name: string, value: string): string[] => (value === "" ? [] : [name, value])

const CLAUDE_TOOLS = "Bash,Read,Edit,Write,Glob,Grep"

/**
 * Claude Code's commands may write to a temporary folder all its sessions share, and need one file there
 * (`cwd-…`). The rest of it is closed: sandbox patterns know no "all but", and ignore upper and lower case.
 */
async function claudeShared(): Promise<string[]> {
  const shared = join((await real("/tmp")) ?? "/tmp", `claude-${process.getuid?.() ?? ""}`)
  if (!linux) return [`${shared}/[-._0-9abd-z]*/**`, `${shared}/c[-._0-9a-vx-z]*/**`]
  const names = await readdir(shared).catch(() => [])
  return names.filter((name) => !name.startsWith("cwd-")).map((name) => join(shared, name))
}

async function claudeCode(task: RoundTask, places: Places): Promise<Start> {
  const { own, beside, tmp, open, closed, answers } = places
  const settings = join(beside, "settings.json")
  const variables = join(answers, ".env.sh")
  await writeFile(variables, `export TMPDIR=${shellQuote(tmp)}\n`)
  const sandbox = {
    enabled: true,
    failIfUnavailable: true,
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: false,
    filesystem: {
      allowWrite: [own],
      denyWrite: await claudeShared(),
      denyRead: closed,
      allowRead: [own, ...open],
    },
    network: { allowedDomains: [], strictAllowlist: true },
  }
  await writeFile(settings, JSON.stringify({ sandbox }))
  return {
    args: [
      ...["-p", ...flag("--model", task.model), ...flag("--effort", task.effort)],
      ...["--restricted", "--safe-mode", "--disable-slash-commands", "--strict-mcp-config"],
      ...["--tools", CLAUDE_TOOLS, "--allowedTools", CLAUDE_TOOLS, "--permission-mode", "dontAsk"],
      ...["--settings", settings, "--no-session-persistence"],
      ...["--output-format", "stream-json", "--verbose"],
    ],
    env: {
      CLAUDE_CODE_TMPDIR: tmp,
      CLAUDE_ENV_FILE: variables,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    },
  }
}

/** The folder Codex's sandbox starts it from again: its own, or npm's where a script starts it. */
const codexProgram = (binary: string): string =>
  /^(.*[\\/]node_modules[\\/]@openai)[\\/]/.exec(binary)?.[1] ?? dirname(binary)

/** The system's own programs and settings, on a Mac and on Linux; what is not there is left out. */
const SYSTEM = [
  ...["/usr", "/bin", "/sbin", "/lib", "/lib64", "/opt", "/etc", "/nix", "/home/linuxbrew"],
  ...["/System", "/Library", "/Applications", "/private/var/db", "/private/var/select"],
]

async function codex(task: RoundTask, places: Places, binary: string): Promise<Start> {
  const { own, open, closed } = places
  const system = await present(SYSTEM)
  // What it may read is named, not what it may not: below a denied folder a plain `cd` fails too.
  const rules: Record<string, string> = {
    ":root": "deny",
    ":slash_tmp": "deny",
    ":minimal": "read",
  }
  for (const path of system) rules[path] = "read"
  // A checkout or a home may lie in one of those.
  for (const path of closed) if (system.some((folder) => holds(folder, path))) rules[path] = "deny"
  for (const path of [...open, codexProgram(binary)]) rules[path] = "read"
  rules[":tmpdir"] = "write"
  rules[own] = "write"
  const filesystem = Object.entries(rules).map((rule) => rule.map((word) => JSON.stringify(word)))
  const profile = `{extends=":workspace",filesystem={${filesystem.map((rule) => rule.join("=")).join(",")}},network={enabled=false}}`
  const settings = [
    'approval_policy="never"',
    'default_permissions="round"',
    `permissions.round=${profile}`,
    "skills.include_instructions=false",
    "analytics.enabled=false",
  ]
  return {
    args: [
      ...["exec", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check"],
      ...["--web-search", "disabled", "--no-subagents", ...CODEX_NO_CONNECTORS],
      // A snapshot of the person's shell would bring what their own files export.
      ...["hooks", "memories", "image_generation", "shell_snapshot"].flatMap((feature) => [
        "--disable",
        feature,
      ]),
      ...settings.flatMap((setting) => ["-c", setting]),
      ...["--json", "-C", own, ...flag("-m", task.model), ...flag("--effort", task.effort), "-"],
    ],
  }
}

/** Without this list it has a browser, web search and jobs of its own, all outside its sandbox. */
const ANTIGRAVITY_AGENT = `---
name: round
description: Works one stage of a round.
tools: [run_command, command_status, view_file, list_dir, grep_search, find_by_name, write_to_file, replace_file_content, multi_replace_file_content]
commandExecutionPolicy: sandbox
excludeDefaultComponents: true
subagent: false
---
You work alone on what the message tells you, in the current folder. Your commands run in a sandbox without a network; one that asks to leave it ends your work at once.
`

/** The entries of `folder` that lead to none of the open paths, or the folder itself when none lies in it. */
async function aside(folder: string, open: readonly string[]): Promise<string[]> {
  if (!open.some((path) => holds(folder, path))) return [folder]
  const names = await readdir(folder)
  return names
    .map((name) => join(folder, name))
    .filter((path) => !open.some((each) => holds(path, each) || holds(each, path)))
}

/** What Antigravity reads in its folder as settings, whoever wrote it. */
const ANTIGRAVITY_READS = [
  ".agents",
  ".agent",
  "_agents",
  ".gemini",
  ".git",
  "AGENTS.md",
  "GEMINI.md",
]

async function antigravity(task: RoundTask, places: Places): Promise<Start> {
  const { own, beside, open, closed } = places
  const agents = join(own, ".agents", "agents")
  await mkdir(agents, { recursive: true })
  await writeFile(join(agents, "round.md"), ANTIGRAVITY_AGENT)
  // Its sandbox opens tool folders and caches of the home and /tmp by itself, and closes the system's
  // other temporary folder, thousands of entries on a Mac. There a denial beats a permission.
  const temporary = await present([tmpdir(), dirname(tmpdir())])
  const byItself = closed.filter((folder) => linux || !temporary.includes(folder))
  const shut = (await Promise.all(byItself.map((folder) => aside(folder, [own, ...open])))).flat()
  // Its own way out checks no address against the rules; one that leads nowhere is the closed network.
  const certFile = join(beside, "proxy.pem")
  await writeFile(certFile, `${rootCertificates[0]}\n`)
  const settings = join(beside, "settings.json")
  await writeFile(
    settings,
    JSON.stringify({
      agentMode: "accept-edits",
      enableTerminalSandbox: true,
      toolPermission: "proceed-in-sandbox",
      allowNonWorkspaceAccess: false,
      sandboxProxy: { http: { address: "127.0.0.1:9", certFile } },
      permissions: {
        allow: open.map((path) => `read_file(${path})`),
        ask: [],
        deny: [
          ...["read_url(*)", "execute_url(*)", "mcp(*)"],
          ...[...new Set(shut)].flatMap((path) => [`read_file(${path})`, `write_file(${path})`]),
          ...[...open, ...ANTIGRAVITY_READS.map((name) => join(own, name))].map(
            (path) => `write_file(${path})`,
          ),
        ],
      },
    }),
  )
  return {
    args: [
      ...["--sandbox", "--mode", "accept-edits", "--agent", "round", "--new-project"],
      // Its models name their effort themselves.
      ...["--disable-slash-commands", ...flag("--model", task.model), "--settings", settings],
      // Its log lies where its commands cannot read it.
      ...["--log-file", join(beside, "agy.log"), "--output-format", "stream-json"],
    ],
    env: { AGY_CLI_DISABLE_AUTO_UPDATE: "1" },
  }
}

/** The command line, its folder and its environment: a handful of plain variables and no sign-in. */
export async function roundCommand(
  ctx: Ctx,
  task: RoundTask,
  binary: string,
): Promise<RoundCommand> {
  const folder = await ownFolder(ctx, task.agent)
  const places = await placesOf(ctx, task, Object.values(folder))
  await clearFolder(places)
  const start =
    task.agent === "codex"
      ? await codex(task, places, binary)
      : await { "claude-code": claudeCode, antigravity }[task.agent](task, places)
  return {
    binary,
    args: start.args,
    cwd: places.own,
    env: {
      ...buildScrubbedCheckEnv(ctx.env, { allowedEnv: ["SHELL"], isolatedTmpDir: places.tmp }),
      ...folder,
      // The person's Git settings are closed to it, and a repository it makes may name no program.
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: "core.fsmonitor",
      GIT_CONFIG_VALUE_0: "false",
      GIT_CONFIG_KEY_1: "core.hooksPath",
      GIT_CONFIG_VALUE_1: "/dev/null",
      // QualityLayer's own hooks step aside: a round is no session of the person's.
      QUALITYLAYER_SESSION_HOOKS: task.agent,
      QUALITYLAYER_NO_BROWSER: "1",
      ...start.env,
    },
  }
}
