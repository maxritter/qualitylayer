// Short questions asked of other programs ("claude --version", "command -v codex") that must never
// leave a process behind. An agent's command is often a wrapper script that resolves the real
// binary in a subshell; killing only the process we started leaves that subshell running, so every
// probe gets its own process group and a timeout (or a normal end) takes the whole group down.

import { spawn, spawnSync } from "node:child_process"
import { statSync } from "node:fs"
import { windows, windowsSystemCommand } from "./platform.ts"

export type ProbeOptions = {
  timeoutMs?: number
  env?: Record<string, string | undefined>
  cwd?: string
}

export type ProbeResult = {
  /** The exit code, or null when the program could not start or was killed. */
  status: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  /** Why it could not start, e.g. ENOENT. */
  error?: string
}

const DEFAULT_TIMEOUT_MS = 5_000

/**
 * How long a program that ended, or was stopped, gets to hand over the rest of its output. Its
 * `close` can stay away for good: something it left in a session of its own still holds the pipe.
 */
export const LAST_OUTPUT_MS = 1_000

/** The first three-part version a tool reports, optionally with its prerelease. */
export function versionFromOutput(text: string | null, includePrerelease = false): string | null {
  const match = /(?<!\d)(\d+\.\d+\.\d+)(?:-[0-9A-Za-z.]+)?/.exec(text ?? "")
  return (includePrerelease ? match?.[0] : match?.[1]) ?? null
}

/** Kills the group `leader` started and everything still in it. Best effort, never throws. */
function killGroup(leader: number): void {
  try {
    if (windows) {
      spawnSync(windowsSystemCommand("taskkill.exe"), ["/T", "/F", "/PID", String(leader)], {
        stdio: "ignore",
        windowsHide: true,
        timeout: 5_000,
      })
    } else {
      process.kill(-leader, "SIGKILL")
    }
  } catch {
    // the group is already gone
  }
}

function killChildPid(child: ReturnType<typeof spawn>): void {
  if (child.pid !== undefined) killGroup(child.pid)
}

function collectProbeOutput(
  child: ReturnType<typeof spawn>,
  timeoutMs: number,
  resolve: (result: ProbeResult) => void,
): void {
  let stdout = ""
  let stderr = ""
  let timedOut = false
  let settled = false
  child.stdout?.setEncoding("utf8")
  child.stdout?.on("data", (chunk: string) => {
    stdout += chunk
  })
  child.stderr?.setEncoding("utf8")
  child.stderr?.on("data", (chunk: string) => {
    stderr += chunk
  })
  const finish = (result: ProbeResult) => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    clearTimeout(last)
    killChildPid(child)
    child.stdout?.destroy()
    child.stderr?.destroy()
    child.unref()
    resolve(result)
  }
  const ended = (code: number | null) =>
    finish({ status: timedOut ? null : code, stdout, stderr, timedOut })
  let last: ReturnType<typeof setTimeout> | undefined
  const stop = (code: number | null) => {
    killChildPid(child)
    last ??= setTimeout(() => ended(code), LAST_OUTPUT_MS)
  }
  const timer = setTimeout(() => {
    timedOut = true
    stop(null)
  }, timeoutMs)
  // A wrapper that exits while its subshell lives on would keep our pipe open: take it down now.
  child.on("exit", stop)
  child.on("error", (error) =>
    finish({
      status: null,
      stdout,
      stderr,
      timedOut,
      error: (error as NodeJS.ErrnoException).code,
    }),
  )
  child.on("close", ended)
}

function invalidProbeArg(value: string): boolean {
  return value.includes("\0")
}

function validateProbeArgv(argv: string[]): { program: string; args: string[] } | ProbeResult {
  const [program, ...args] = argv
  if (program === undefined || program.trim() === "") {
    return { status: null, stdout: "", stderr: "", timedOut: false, error: "no command" }
  }
  if (invalidProbeArg(program) || args.some(invalidProbeArg)) {
    return { status: null, stdout: "", stderr: "", timedOut: false, error: "EINVAL" }
  }
  return { program, args }
}

/** Runs `argv` in its own process group; killed, with everything it started, after the timeout. */
export function probe(argv: string[], options: ProbeOptions = {}): Promise<ProbeResult> {
  const checked = validateProbeArgv(argv)
  if ("timedOut" in checked) return Promise.resolve(checked)
  const { program, args } = checked
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  let child: ReturnType<typeof spawn>
  try {
    child = spawn(program, args, {
      env: options.env as NodeJS.ProcessEnv | undefined,
      cwd: options.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      detached: !windows,
      shell: false,
      windowsHide: true,
    })
  } catch (error) {
    return Promise.resolve({
      status: null,
      stdout: "",
      stderr: "",
      timedOut: false,
      error: String(error),
    })
  }
  return new Promise((resolve) => collectProbeOutput(child, timeoutMs, resolve))
}

const SYNC_WORKER_BUFFER_BYTES = 262_144
const SYNC_WORKER_SOURCE = `
import { spawn } from "node:child_process";
const MAX_OUTPUT = 120_000;
self.onmessage = ({ data }) => {
  const { sab, program, args, timeoutMs, cwd, env } = data;
  const ctrl = new Int32Array(sab, 0, 1);
  const out = new Uint8Array(sab, 4);
  let stdout = "";
  let stderr = "";
  let timedOut = false;
  let settled = false;
  let child;
  const kill = () => {
    if (child?.pid !== undefined) {
      try { process.kill(-child.pid, "SIGKILL"); } catch {}
    }
  };
  const finish = (result) => {
    if (settled) return;
    settled = true;
    kill();
    const encoded = new TextEncoder().encode(JSON.stringify(result));
    const size = Math.min(encoded.length, out.length);
    out.set(encoded.subarray(0, size));
    Atomics.store(ctrl, 0, size + 1);
    Atomics.notify(ctrl, 0);
  };
  try {
    child = spawn(program, args, {
      env,
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
      shell: false,
      windowsHide: true,
    });
  } catch (error) {
    finish({ status: null, stdout: "", stderr: "", timedOut: false, error: error?.code ?? String(error) });
    return;
  }
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk) => {
    if (stdout.length < MAX_OUTPUT) stdout += chunk.slice(0, MAX_OUTPUT - stdout.length);
  });
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk) => {
    if (stderr.length < MAX_OUTPUT) stderr += chunk.slice(0, MAX_OUTPUT - stderr.length);
  });
  const ended = (code) => {
    clearTimeout(timer);
    finish({ status: timedOut ? null : code, stdout, stderr, timedOut });
  };
  let last;
  const stop = (code) => {
    kill();
    last ??= setTimeout(() => ended(code), ${LAST_OUTPUT_MS});
  };
  const timer = setTimeout(() => { timedOut = true; stop(null); }, timeoutMs);
  child.on("exit", stop);
  child.on("error", (error) => {
    clearTimeout(timer);
    finish({ status: null, stdout, stderr, timedOut, error: error?.code ?? String(error) });
  });
  child.on("close", ended);
};
`

function spawnDirectSync(
  program: string,
  args: string[],
  options: ProbeOptions,
  timeoutMs: number,
): ProbeResult {
  const run = spawnSync(program, args, {
    encoding: "utf8",
    env: options.env as NodeJS.ProcessEnv | undefined,
    cwd: options.cwd,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: timeoutMs,
    killSignal: "SIGKILL",
    shell: false,
    windowsHide: true,
  })
  const timedOut = (run.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT"
  if (timedOut && run.pid !== undefined && windows) killGroup(run.pid)
  return {
    status: run.error === undefined ? run.status : null,
    stdout: run.stdout ?? "",
    stderr: run.stderr ?? "",
    timedOut,
    ...(run.error !== undefined && !timedOut
      ? { error: (run.error as NodeJS.ErrnoException).code }
      : {}),
  }
}

function probePosixDetachedSync(
  program: string,
  args: string[],
  options: ProbeOptions,
  timeoutMs: number,
): ProbeResult | null {
  if (typeof SharedArrayBuffer === "undefined" || typeof Worker === "undefined") return null
  let url: string | null = null
  let worker: Worker | null = null
  try {
    const sab = new SharedArrayBuffer(4 + SYNC_WORKER_BUFFER_BYTES)
    const ctrl = new Int32Array(sab, 0, 1)
    const data = new Uint8Array(sab, 4)
    url = URL.createObjectURL(new Blob([SYNC_WORKER_SOURCE], { type: "application/javascript" }))
    worker = new Worker(url)
    worker.postMessage({
      sab,
      program,
      args,
      timeoutMs,
      cwd: options.cwd,
      env: options.env,
    })
    Atomics.wait(ctrl, 0, 0, timeoutMs + 3_000)
    const written = Atomics.load(ctrl, 0) - 1
    if (written <= 0) return { status: null, stdout: "", stderr: "", timedOut: true }
    return JSON.parse(new TextDecoder().decode(data.slice(0, written))) as ProbeResult
  } catch {
    return null
  } finally {
    worker?.terminate()
    if (url !== null) URL.revokeObjectURL(url)
  }
}

/** `probe`, for callers that cannot wait asynchronously. Executes directly with `shell: false`. */
export function probeSync(argv: string[], options: ProbeOptions = {}): ProbeResult {
  const checked = validateProbeArgv(argv)
  if ("timedOut" in checked) return checked
  const { program, args } = checked
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  if (windows) return spawnDirectSync(program, args, options, timeoutMs)
  return (
    probePosixDetachedSync(program, args, options, timeoutMs) ??
    spawnDirectSync(program, args, options, timeoutMs)
  )
}

const answers = new Map<string, string | null>()

/** What a file is, as far as a cached answer about it goes: its path, size and time. */
function fileKey(path: string): string {
  const info = statSync(path, { throwIfNoEntry: false })
  return `${path}\0${info?.size ?? 0}\0${info?.mtimeMs ?? 0}`
}

/**
 * The first line of `command --version`'s output, asked at most once per process for a program
 * file that has not changed. `null` when it fails, times out or does not exist.
 */
export async function versionTextOf(
  path: string,
  argv: string[],
  options: ProbeOptions = {},
): Promise<string | null> {
  const key = `${fileKey(path)}\0${argv.join(" ")}`
  if (answers.has(key)) return answers.get(key) ?? null
  const result = await probe(argv, options)
  const text = result.status === 0 ? result.stdout || result.stderr : null
  answers.set(key, text)
  return text
}

/** `versionTextOf` for callers that cannot wait. */
export function versionTextOfSync(
  path: string,
  argv: string[],
  options: ProbeOptions = {},
): string | null {
  const key = `${fileKey(path)}\0${argv.join(" ")}`
  if (answers.has(key)) return answers.get(key) ?? null
  const result = probeSync(argv, options)
  const text = result.status === 0 ? result.stdout || result.stderr : null
  answers.set(key, text)
  return text
}
