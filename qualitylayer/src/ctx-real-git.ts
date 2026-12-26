import { isAbsolute, resolve } from "node:path"
import { boundedText } from "./bounded-stream.ts"
import { gitProgram } from "./core/git-program.ts"
import { findCommand } from "./core/install/agents-found.ts"
import { queryCodexHooks } from "./core/install/codex-hook-trust.ts"
import { canonicalPath, stopOwnedSubprocess } from "./core/platform.ts"
import { type Ctx, type Git, type GitOptions, type GitResult, withoutRepositoryGit } from "./ctx.ts"

// Keep incomplete multibyte sequences between reads, including a final malformed byte.
// Match buffered Git output exactly, including an initial byte order mark.
async function streamText(stream: ReadableStream<Uint8Array>, emit: (text: string) => void) {
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true })
  const reader = stream.getReader()
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      emit(decoder.decode(chunk.value, { stream: true }))
    }
    emit(decoder.decode())
    return { text: "", exceeded: false }
  } finally {
    reader.releaseLock()
  }
}

async function execGit(
  cwd: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
  { maxOutputBytes, onStdout }: GitOptions = {},
): Promise<GitResult> {
  let proc: ReturnType<typeof Bun.spawn> | undefined
  try {
    // The live environment: Bun hands a child the one the process started with unless told, so the
    // server's login-shell PATH would never reach git.
    // App polling reads must not refresh the index under an optional lock while the session commits.
    // Required write locks (add/commit) still apply with this global Git option.
    const child = Bun.spawn([gitProgram(env), "--no-optional-locks", ...args], {
      cwd,
      env,
      stdout: "pipe",
      stderr: "pipe",
    })
    proc = child
    const stdoutRead = onStdout
      ? streamText(child.stdout, onStdout)
      : maxOutputBytes === undefined
        ? new Response(child.stdout).arrayBuffer().then((bytes) => ({
            text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes),
            exceeded: false,
          }))
        : boundedText(child.stdout, maxOutputBytes, () => child.kill("SIGKILL"))
    const stderrRead =
      maxOutputBytes === undefined
        ? new Response(child.stderr).text().then((text) => ({ text, exceeded: false }))
        : boundedText(child.stderr, maxOutputBytes, () => child.kill("SIGKILL"))
    const [stdout, stderr, code] = await Promise.all([stdoutRead, stderrRead, child.exited])
    if (stdout.exceeded || stderr.exceeded)
      return { code: 125, stdout: "", stderr: "File exceeds the source reading limit" }
    return { code, stdout: stdout.text, stderr: stderr.text }
  } catch (cause) {
    if (proc) await stopOwnedSubprocess(proc)
    return { code: 127, stdout: "", stderr: String(cause) }
  }
}

/**
 * `git` for at most `timeoutMs`. Past it git is killed and its output let go: a filter git started
 * can hold that pipe open long after git is gone, and would keep this process alive with it.
 */
async function execGitWithin(
  cwd: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<GitResult> {
  try {
    const child = Bun.spawn([gitProgram(env), "--no-optional-locks", ...args], {
      cwd,
      env,
      stdout: "pipe",
      stderr: "ignore",
    })
    const reader = child.stdout.getReader()
    let late = false
    const timer = setTimeout(() => {
      late = true
      child.kill("SIGKILL")
      reader.cancel().catch(() => {})
    }, timeoutMs)
    const chunks: Uint8Array[] = []
    try {
      for (let read = await reader.read(); !read.done; read = await reader.read())
        chunks.push(read.value)
      const code = await child.exited
      if (late) return { code: 124, stdout: "", stderr: `git took over ${timeoutMs} ms` }
      return {
        code,
        stdout: new TextDecoder("utf-8", { ignoreBOM: true }).decode(Buffer.concat(chunks)),
        stderr: "",
      }
    } finally {
      clearTimeout(timer)
    }
  } catch (cause) {
    return { code: 127, stdout: "", stderr: String(cause) }
  }
}

async function runGitLine(
  cwd: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  const { code, stdout } = await execGit(cwd, args, env)
  if (code !== 0) return null
  const line = stdout.trim()
  return line.length > 0 ? line : null
}

function buildGitEnvironment(
  vars: Record<string, string | undefined>,
  hasCustomEnv: boolean,
  childRepository = false,
): NodeJS.ProcessEnv {
  const child = { ...process.env, ...vars }
  // A supplied environment owns its Git namespace. Ambient hook routing must never direct a
  // fixture's add/commit at another repository, while normal contexts keep the user's routing.
  if (hasCustomEnv)
    for (const key of Object.keys(process.env))
      if (key.startsWith("GIT_") && !(key in vars)) delete child[key]
  // A submodule has its own index/work tree/object store. Preserve user config and credentials,
  // but never carry the parent's hook/snapshot namespace into the child's queries.
  if (childRepository) withoutRepositoryGit(child)
  return child
}

type RepoAnswerCache = Map<string, { at: number; answer: Promise<string | null> }>

function cachedRepoAnswer(
  cache: RepoAnswerCache,
  key: string,
  load: () => Promise<string | null>,
): Promise<string | null> {
  const now = Date.now()
  const kept = cache.get(key)
  if (kept !== undefined && now - kept.at < 2000) return kept.answer
  const answer = load()
  cache.set(key, { at: now, answer })
  const forget = () => {
    if (cache.get(key)?.answer === answer) cache.delete(key)
  }
  answer.then((found) => (found === null ? forget() : undefined), forget)
  return answer
}

export function createRealGit(
  vars: Record<string, string | undefined>,
  hasCustomEnv: boolean,
): Git {
  // One command asks "which repository is this?" about twenty times, each a git process. A found
  // answer is kept for two seconds, so a command spawns git for it once; a miss is never kept.
  const repoAnswers: RepoAnswerCache = new Map()
  const gitEnv = (childRepository = false) =>
    buildGitEnvironment(vars, hasCustomEnv, childRepository)
  return {
    run: (cwd, args, options) => {
      const env = gitEnv(options?.childRepository)
      return options?.timeoutMs === undefined
        ? execGit(cwd, args, env, options)
        : execGitWithin(cwd, args, env, options.timeoutMs)
    },
    commonDir: (cwd) =>
      cachedRepoAnswer(repoAnswers, `common:${cwd}`, async () => {
        const dir = await runGitLine(cwd, ["rev-parse", "--git-common-dir"], gitEnv())
        if (dir === null) return null
        return canonicalPath(isAbsolute(dir) ? resolve(dir) : resolve(cwd, dir))
      }),
    topLevel: (cwd) =>
      cachedRepoAnswer(repoAnswers, `top:${cwd}`, async () => {
        const dir = await runGitLine(cwd, ["rev-parse", "--show-toplevel"], gitEnv())
        return dir === null ? null : canonicalPath(resolve(dir))
      }),
  }
}

async function readBunVersion(
  cwd: string,
  vars: Record<string, string | undefined>,
): Promise<string | null> {
  try {
    const child = Bun.spawn(["bun", "--version"], {
      cwd,
      env: { ...process.env, ...vars },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    })
    let expired = false
    const timer = setTimeout(() => {
      expired = true
      child.kill()
    }, 10_000)
    try {
      const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()])
      return !expired && code === 0 && output.trim() ? output.trim() : null
    } finally {
      clearTimeout(timer)
    }
  } catch {
    return null
  }
}

export function createRealRuntime(
  vars: Record<string, string | undefined>,
  getCtx: () => Ctx,
): NonNullable<Ctx["runtime"]> {
  return {
    codexHooks: async (codexHome: string, cwd: string): Promise<unknown> => {
      const command = await findCommand(getCtx(), "codex")
      return command === null ? null : queryCodexHooks(command, { codexHome, cwd, env: vars })
    },
    bunVersion: (cwd: string) => readBunVersion(cwd, vars),
  }
}
