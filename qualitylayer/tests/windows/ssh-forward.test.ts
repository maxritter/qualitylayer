// A machine is reached through ssh's forward, and the forward's local end must be out of a browser's
// reach: a browser sends its cookies for 127.0.0.1 to every port of 127.0.0.1. On macOS and Linux
// the local end is a socket file. Windows' own ssh is not known to forward to one, so there the
// local end is a port on another loopback address. This proves that route on Windows itself, with
// the system's ssh.exe against an ssh server on the same computer (the App proof starts one).
//
// It also records, without asserting, whether ssh.exe accepts a socket file after all: if it does,
// the Windows path can go.

import { afterEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { connect } from "node:net"
import { join } from "node:path"

const dir = process.env.QL_SSH_FORWARD_DIR ?? ""
const user = process.env.QL_SSH_FORWARD_USER ?? ""
const ssh = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "OpenSSH", "ssh.exe")
const here = process.platform === "win32" && dir !== "" && user !== ""
// A runner that is meant to prove this must not skip it silently.
if (process.platform === "win32" && !here && process.env.QUALITYLAYER_REQUIRE_APP === "1")
  throw new Error("the ssh forward proof needs QL_SSH_FORWARD_DIR and QL_SSH_FORWARD_USER")

const children: { kill(): void; exited: Promise<number> }[] = []
const servers: { stop(force: boolean): void }[] = []
afterEach(async () => {
  for (const child of children.splice(0)) {
    child.kill()
    await child.exited
  }
  for (const server of servers.splice(0)) server.stop(true)
})

/** What every ssh of QualityLayer is started with, plus the run's own key and known-hosts file. */
const base = () => [
  ssh,
  "-F",
  "NUL",
  "-i",
  join(dir, "id"),
  "-o",
  "IdentitiesOnly=yes",
  "-o",
  `UserKnownHostsFile=${join(dir, "known_hosts")}`,
  "-o",
  "BatchMode=yes",
  "-o",
  "ConnectTimeout=10",
  "-o",
  "ExitOnForwardFailure=yes",
]

const answers = (host: string, port: number): Promise<boolean> =>
  new Promise((done) => {
    const socket = connect({ host, port })
    const over = (ok: boolean) => {
      socket.destroy()
      done(ok)
    }
    socket.setTimeout(1000, () => over(false))
    socket.once("connect", () => over(true))
    socket.once("error", () => over(false))
  })

async function until(what: () => Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await what()) return true
    await Bun.sleep(200)
  }
  return false
}

/** A free port: taken and given back. */
function freePort(host: string): number {
  const probe = Bun.serve({ hostname: host, port: 0, fetch: () => new Response("") })
  const port = probe.port as number
  probe.stop(true)
  return port
}

describe.skipIf(!here)("ssh.exe's forward for a machine", () => {
  test("it runs a command without a terminal", async () => {
    const run = Bun.spawn([...base(), `${user}@127.0.0.1`, "echo", "reached"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    })
    const [out, errors, code] = await Promise.all([
      new Response(run.stdout).text(),
      new Response(run.stderr).text(),
      run.exited,
    ])
    expect({ code, out: out.trim(), errors }).toMatchObject({ code: 0, out: "reached" })
  })

  test("it holds a forward on 127.0.0.2 that a request passes through, and 127.0.0.1 has no such port", async () => {
    const machine = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => Response.json({ host: request.headers.get("host") }),
    })
    servers.push(machine)
    const local = freePort("127.0.0.2")
    const forward = Bun.spawn(
      [...base(), "-N", "-L", `127.0.0.2:${local}:127.0.0.1:${machine.port}`, `${user}@127.0.0.1`],
      { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
    )
    children.push(forward)

    const up = await until(() => answers("127.0.0.2", local), 20_000)
    if (!up) {
      forward.kill()
      throw new Error(`the forward never came up: ${await new Response(forward.stderr).text()}`)
    }
    const through = await fetch(`http://127.0.0.2:${local}/api/config`, {
      headers: { host: `127.0.0.1:${machine.port}` },
    })
    expect(through.status).toBe(200)
    expect(await through.json()).toEqual({ host: `127.0.0.1:${machine.port}` })
    // The address a browser holds this computer's cookies for does not lead to the forward.
    expect(await answers("127.0.0.1", local)).toBe(false)

    // The forward's ssh ends when it is told to, so a reconnect can take the port again.
    forward.kill()
    await forward.exited
    expect(await until(async () => !(await answers("127.0.0.2", local)), 5_000)).toBe(true)
  })

  test("whether it accepts a socket file as the local end is written down, not required", async () => {
    const machine = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("ok") })
    servers.push(machine)
    const socket = join(dir, "forward.sock")
    const forward = Bun.spawn(
      [...base(), "-N", "-L", `${socket}:127.0.0.1:${machine.port}`, `${user}@127.0.0.1`],
      { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
    )
    children.push(forward)
    const made = await until(async () => existsSync(socket) || forward.exitCode !== null, 10_000)
    const accepted = made && existsSync(socket)
    if (!accepted) forward.kill()
    const said = accepted ? "" : (await new Response(forward.stderr).text()).trim().split("\n")[0]
    console.log(
      `ssh-forward: a socket file as the local end is ${accepted ? "accepted" : `refused (${said || "no message"})`}`,
    )
    expect(typeof accepted).toBe("boolean")
  })
})
