// Git run for the person's own click (Create pull request): a commit or a push with their hooks,
// signing, author and credentials, and everything it prints kept, because that output is the answer
// when a hook or a remote says no. Reads go through `ctx.git`; only these writes come here.

import type { Ctx } from "../../ctx.ts"
import { REPOSITORY_GIT_ENV } from "../../ctx.ts"
import { stopOwnedSubprocess } from "../platform.ts"

/** A commit hook may run a whole check suite; past this it is stopped and the person told. */
const LIMIT_MS = 10 * 60_000
const OUTPUT_MAX = 8_000

export type PersonGit = { code: number; out: string; said: string }

const GIT_NAMES = [
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_NOSYSTEM",
]

/** The context's own environment, without what would point git at another repository. */
function environment(ctx: Ctx, extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const name of new Set([...Object.keys(process.env), "PATH", "HOME", ...GIT_NAMES])) {
    const value = ctx.env.get(name)
    if (value !== undefined) env[name] = value
  }
  for (const name of REPOSITORY_GIT_ENV) delete env[name]
  // Nobody sits at this process's terminal: git says what it lacks instead of waiting for an answer.
  return { ...env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", ...extra }
}

/**
 * For a look the person did not ask to sign in for: git, ssh and the credential helpers use what is
 * there already and open no window or prompt. Another ssh program than OpenSSH keeps its own ways.
 */
export async function askNobody(ctx: Ctx, cwd: string): Promise<Record<string, string>> {
  const quiet = { GIT_ASKPASS: "", GCM_INTERACTIVE: "never", SSH_ASKPASS_REQUIRE: "never" }
  const set = ctx.env.get("GIT_SSH_COMMAND")
  const kept = set ?? (await ctx.git.run(cwd, ["config", "core.sshCommand"])).stdout.trim()
  const command = kept || (ctx.env.get("GIT_SSH") ? "" : "ssh")
  return /^(?:\S*\/)?ssh(?:\s|$)/.test(command)
    ? { ...quiet, GIT_SSH_COMMAND: `${command} -o BatchMode=yes` }
    : quiet
}

/** The end of what a command printed, where a hook says why it stopped. */
function tail(text: string): string {
  const clean = Bun.stripANSI(text).trim()
  return clean.length > OUTPUT_MAX ? `…\n${clean.slice(-OUTPUT_MAX)}` : clean
}

/**
 * The context with git asked anew for every read. The App's server keeps git's answers for a moment,
 * and a branch switched or a commit made a moment ago is exactly what a step must see.
 */
export function askingGit(ctx: Ctx): Ctx {
  const { git } = ctx
  const run: Ctx["git"]["run"] = (cwd, args, options) =>
    git.run(cwd, args, { ...options, fresh: true })
  return { ...ctx, git: { ...git, run } }
}

/** What the server kept of git is about the repository before a step wrote to it. */
export function forgetGit(ctx: Ctx): void {
  if ("dropCaches" in ctx.git && typeof ctx.git.dropCaches === "function") ctx.git.dropCaches()
}

export async function personGit(
  ctx: Ctx,
  cwd: string,
  args: string[],
  options: { env?: Record<string, string>; input?: string | Uint8Array; limitMs?: number } = {},
): Promise<PersonGit> {
  const { limitMs = LIMIT_MS } = options
  const proc = Bun.spawn(["git", ...args], {
    cwd,
    env: environment(ctx, options.env ?? {}),
    stdin: options.input === undefined ? "ignore" : Buffer.from(options.input),
    stdout: "pipe",
    stderr: "pipe",
  })
  const finished = Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), limitMs)
  })
  const ended = await Promise.race([finished, late])
  clearTimeout(timer)
  if (ended === null) {
    await stopOwnedSubprocess(proc)
    const long = limitMs < 60_000 ? `${limitMs / 1000} seconds` : `${limitMs / 60_000} minutes`
    return { code: 124, out: "", said: `It took over ${long} and was stopped.` }
  }
  const [stdout, stderr, code] = ended
  return { code, out: stdout, said: tail([stderr, stdout].filter(Boolean).join("\n")) }
}
