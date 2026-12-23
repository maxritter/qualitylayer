// Local server HTTP client, TTY prompts, and formatting helpers for `qualitylayer machines`.

import { closeSync, openSync, readSync, writeSync } from "node:fs"
import { type Ctx, err, type Result } from "../../ctx.ts"
import type { Lock } from "../../server/lock.ts"
import type { MachineView } from "../../server/machines/manager.ts"

export const MACHINES_USAGE =
  "usage: qualitylayer machines list · add <user@host> [--name <name>] [--password-stdin] [--trust SHA256:…] · add --container <name> · containers · snippet [--port <n>] · nearby · status <name> · pair <name> · retry <name> · trust <name> [--fingerprint SHA256:…] · rename <name> <new name> · update <name> · sessions <name> · remove <name> [--keep-key]"

export const badMachineArgs = (message: string): Result<unknown> =>
  err({ code: "bad_args", message })

export function machineFlag(args: string[], name: string): string | undefined {
  const at = args.indexOf(`--${name}`)
  return at === -1 ? undefined : args[at + 1]
}

export type AskedMachine =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; message: string }

export type MachineRequest = {
  method: string
  path: string
  body?: unknown
  timeoutMs?: number
}

/** One request to this computer's server, with its key. */
export async function askMachine(
  ctx: Ctx,
  lock: Lock,
  request: MachineRequest,
): Promise<AskedMachine> {
  const { method, path, body, timeoutMs = 120_000 } = request
  try {
    const response = await ctx.http.fetch(`http://127.0.0.1:${lock.port}${path}`, {
      method,
      headers: {
        "x-qualitylayer-token": lock.token,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const said = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok || said.ok !== true) {
      const reason =
        typeof said.error === "object" && said.error !== null && "message" in said.error
          ? said.error.message
          : said.error
      return {
        ok: false,
        message: typeof reason === "string" ? reason : `the server answered ${response.status}`,
      }
    }
    return { ok: true, body: said }
  } catch (cause) {
    return {
      ok: false,
      message: `the server did not answer: ${cause instanceof Error ? cause.message : String(cause)}`,
    }
  }
}

export function stateWords(machine: MachineView): string {
  switch (machine.state) {
    case "connected":
      return "connected"
    case "needs-you":
      return `key refused · machines pair ${machine.name}`
    case "unknown-host":
      return `host key changed · machines trust ${machine.name}`
    case "connecting":
      return "connecting"
    default:
      return `offline${machine.reason ? ` · ${machine.reason}` : ""}`
  }
}

export const sayMachine = (line: string) => process.stderr.write(`${line}\n`)

/** One line a terminal reads, the input hidden for a password. */
export function promptTty(question: string, hidden: boolean): string | null {
  let tty: number
  try {
    tty = openSync("/dev/tty", "r+")
  } catch {
    return null
  }
  try {
    if (hidden) Bun.spawnSync(["stty", "-echo"], { stdin: tty })
    writeSync(tty, question)
    const bytes: number[] = []
    const one = Buffer.alloc(1)
    while (readSync(tty, one, 0, 1, null) === 1) {
      const byte = one.readUInt8(0)
      if (byte === 10 || byte === 13) break
      bytes.push(byte)
    }
    return Buffer.from(bytes).toString("utf8")
  } finally {
    try {
      if (hidden) {
        Bun.spawnSync(["stty", "echo"], { stdin: tty })
        writeSync(tty, "\n")
      }
    } finally {
      closeSync(tty)
    }
  }
}

export const isInteractiveTty = (): boolean =>
  process.stdin.isTTY === true || process.stderr.isTTY === true

export async function machineNamed(
  ctx: Ctx,
  lock: Lock,
  name: string | undefined,
): Promise<MachineView | Result<unknown>> {
  if (name === undefined || name === "") return badMachineArgs(MACHINES_USAGE)
  const listed = await askMachine(ctx, lock, { method: "GET", path: "/api/machines" })
  if (!listed.ok) return badMachineArgs(listed.message)
  const machines = (listed.body.machines ?? []) as MachineView[]
  const found = machines.find((one) => one.id === name || one.name === name || one.target === name)
  return (
    found ??
    badMachineArgs(`No machine is called ${name}. \`qualitylayer machines list\` shows them.`)
  )
}
