import type { Ctx } from "../../ctx.ts"
import { type GitObjectFormat, gitObjectId } from "../git/object-id.ts"
import { endWithThisProcess, stopOwnedSubprocess, windows } from "../platform.ts"

export type GitObjectReadRequest = Readonly<{
  oid: string
  kind: "blob" | "tree"
  maximum: number
  algorithm: GitObjectFormat
}>
export type GitObjectReader = (
  ctx: Ctx,
  root: string,
  object: GitObjectReadRequest,
) => Promise<Uint8Array>

async function limited(stream: ReadableStream<Uint8Array>, maximum: number, stop: () => void) {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let used = 0
  try {
    for (;;) {
      const item = await reader.read()
      if (item.done) return new Uint8Array(Buffer.concat(chunks))
      used += item.value.length
      if (used > maximum) {
        stop()
        throw new Error("Git memory object exceeds its byte limit")
      }
      chunks.push(item.value)
    }
  } finally {
    reader.releaseLock()
  }
}

/** A pathname lookup supplies bytes only; the immutable snapshot's object id supplies authority. */
export async function readGitObject(ctx: Ctx, root: string, object: GitObjectReadRequest) {
  const { oid, kind, maximum, algorithm } = object
  if (!new RegExp(`^[a-f0-9]{${algorithm === "sha1" ? 40 : 64}}$`).test(oid))
    throw new Error("Invalid memory Git object id")
  const child = Bun.spawn(
    [
      "git",
      "--no-optional-locks",
      "--no-replace-objects",
      "-c",
      "core.fsmonitor=false",
      "cat-file",
      kind,
      oid,
    ],
    {
      cwd: root,
      env: {
        PATH: ctx.env.get("PATH"),
        HOME: ctx.env.get("HOME"),
        XDG_CONFIG_HOME: ctx.env.get("XDG_CONFIG_HOME") ?? process.env.XDG_CONFIG_HOME,
        XDG_CACHE_HOME: ctx.env.get("XDG_CACHE_HOME") ?? process.env.XDG_CACHE_HOME,
        XDG_STATE_HOME: ctx.env.get("XDG_STATE_HOME") ?? process.env.XDG_STATE_HOME,
        TMPDIR: ctx.env.get("TMPDIR") ?? process.env.TMPDIR,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: windows ? "NUL" : "/dev/null",
        GIT_TERMINAL_PROMPT: "0",
        GIT_NO_LAZY_FETCH: "1",
        GIT_OPTIONAL_LOCKS: "0",
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    },
  )
  const stop = () => {
    try {
      child.kill("SIGKILL")
    } catch {
      /* The child already exited. */
    }
  }
  const forget = endWithThisProcess({ kill: stop })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    stop()
  }, 2000)
  try {
    const bytes = await limited(child.stdout, maximum, stop)
    const code = await child.exited
    if (timedOut || code !== 0) throw new Error("Could not read the selected memory Git object")
    if (gitObjectId(kind, bytes, algorithm) !== oid)
      throw new Error("Git memory object does not match the pinned index snapshot")
    return bytes
  } catch (cause) {
    await stopOwnedSubprocess(child)
    throw cause
  } finally {
    clearTimeout(timer)
    forget()
  }
}
