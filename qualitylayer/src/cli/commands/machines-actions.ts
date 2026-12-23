// Subcommand handlers for `qualitylayer machines`.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { Lock } from "../../server/lock.ts"
import type { MachineView } from "../../server/machines/manager.ts"
import type { PairingView } from "../../server/machines/pairing.ts"
import {
  askMachine,
  badMachineArgs,
  isInteractiveTty,
  MACHINES_USAGE,
  machineFlag,
  promptTty,
  stateWords,
} from "./machines-client.ts"
import { followPairing } from "./machines-pair.ts"

export async function listMachinesCmd(ctx: Ctx, lock: Lock): Promise<Result<unknown>> {
  const listed = await askMachine(ctx, lock, { method: "GET", path: "/api/machines" })
  if (!listed.ok) return badMachineArgs(listed.message)
  const machines = (listed.body.machines ?? []) as MachineView[]
  return ok({
    machines,
    printed:
      machines.length === 0
        ? "No machines yet. Add one: qualitylayer machines add <user@host>"
        : machines.map((one) => `${one.name}  ${one.target}  ${stateWords(one)}`).join("\n"),
  })
}

export async function listContainersCmd(ctx: Ctx, lock: Lock): Promise<Result<unknown>> {
  const listed = await askMachine(ctx, lock, { method: "GET", path: "/api/machines/containers" })
  if (!listed.ok) return badMachineArgs(listed.message)
  if (listed.body.docker !== true)
    return ok({
      docker: false,
      message: `${listed.body.reason ?? "No Docker found"}. Start Docker or OrbStack.`,
    })
  const found = (listed.body.containers ?? []) as {
    name: string
    folder: string
    port: number | null
    added: boolean
  }[]
  const formatContainer = (one: (typeof found)[number]) => {
    const status = one.added
      ? "added"
      : one.port === null
        ? "needs ssh · qualitylayer machines snippet"
        : `ssh on ${one.port} · qualitylayer machines add --container ${one.name}`
    return `${one.name}  ${one.folder}  ${status}`
  }
  return ok({
    ...listed.body,
    printed:
      found.length === 0
        ? `No running dev containers (${listed.body.engine}).`
        : found.map(formatContainer).join("\n"),
  })
}

export async function listNearbyCmd(ctx: Ctx, lock: Lock): Promise<Result<unknown>> {
  const listed = await askMachine(ctx, lock, { method: "GET", path: "/api/machines/nearby" })
  if (!listed.ok) return badMachineArgs(listed.message)
  const found = (listed.body.nearby ?? []) as { host: string; user: string }[]
  return ok({
    nearby: found,
    printed:
      found.length === 0
        ? "No computers nearby announce ssh."
        : found.map((one) => `${one.user}@${one.host}`).join("\n"),
  })
}

export async function addMachineCmd(
  ctx: Ctx,
  lock: Lock,
  rest: string[],
): Promise<Result<unknown>> {
  const container = machineFlag(rest, "container")
  const target = rest.find(
    (arg, at) =>
      !arg.startsWith("--") && !["--name", "--trust", "--container"].includes(rest[at - 1] ?? ""),
  )
  if (container === undefined && target === undefined) return badMachineArgs(MACHINES_USAGE)
  const started = await askMachine(ctx, lock, {
    method: "POST",
    path: "/api/machines/pairings",
    body:
      container !== undefined ? { container } : { target, name: machineFlag(rest, "name") ?? "" },
  })
  if (!started.ok) return badMachineArgs(started.message)
  return followPairing(ctx, lock, started.body.pairing as PairingView, rest)
}

function verifyFingerprintChoice(
  machine: MachineView,
  shown: string,
  changed: boolean,
  given: string | undefined,
): Result<"trust" | "unchanged"> {
  if (given !== undefined) {
    return shown.endsWith(given.replace(/^\S+\s/, ""))
      ? ok("trust")
      : (badMachineArgs(
          `${machine.name} shows ${shown}, not ${given}. Nothing was changed.`,
        ) as Result<"trust" | "unchanged">)
  }
  if (!changed) return ok("unchanged")
  if (!isInteractiveTty())
    return badMachineArgs(
      `${machine.name}'s host key changed; it shows ${shown}. If it was reinstalled, run: qualitylayer machines trust ${machine.name} --fingerprint ${shown.split(" ").pop()}`,
    ) as Result<"trust" | "unchanged">
  const sure = promptTty(
    `  ${machine.name} now shows ${shown}. Reinstalled? Trust it [y/N]: `,
    false,
  )
  return sure?.trim().toLowerCase() === "y"
    ? ok("trust")
    : (badMachineArgs("Not trusted. Nothing was changed.") as Result<"trust" | "unchanged">)
}

export async function trustMachineCmd(
  ctx: Ctx,
  lock: Lock,
  machine: MachineView,
  path: string,
  rest: string[],
): Promise<Result<unknown>> {
  const look = await askMachine(ctx, lock, { method: "GET", path: `${path}/host-key` })
  if (!look.ok) return badMachineArgs(look.message)
  const shown = String(look.body.fingerprint)
  const checked = verifyFingerprintChoice(
    machine,
    shown,
    look.body.changed === true,
    machineFlag(rest, "fingerprint"),
  )
  if (!checked.ok) return checked
  if (checked.data === "unchanged")
    return ok({ fingerprint: shown, message: `${machine.name} shows ${shown}, the key ssh knows.` })
  const done = await askMachine(ctx, lock, {
    method: "POST",
    path: `${path}/host-key`,
    body: { fingerprint: shown },
  })
  return done.ok
    ? ok({ message: `Trusted ${shown} for ${machine.name}; connecting.` })
    : badMachineArgs(done.message)
}

export async function renameMachineCmd(
  ctx: Ctx,
  lock: Lock,
  machine: MachineView,
  path: string,
  rest: string[],
): Promise<Result<unknown>> {
  const name = rest.slice(1).join(" ").trim()
  if (name === "") return badMachineArgs(MACHINES_USAGE)
  const done = await askMachine(ctx, lock, { method: "PATCH", path, body: { name } })
  return done.ok
    ? ok({ message: `${machine.name} is now called ${name}.` })
    : badMachineArgs(done.message)
}

/** Installing over ssh downloads a release on the other computer first. */
const UPDATE_TIMEOUT_MS = 15 * 60_000

/** Install this computer's QualityLayer version on the machine. */
export async function updateMachineCmd(
  ctx: Ctx,
  lock: Lock,
  machine: MachineView,
  path: string,
  rest: string[],
): Promise<Result<unknown>> {
  if (rest.length > 1) return badMachineArgs(MACHINES_USAGE)
  const done = await askMachine(ctx, lock, {
    method: "POST",
    path: `${path}/update`,
    timeoutMs: UPDATE_TIMEOUT_MS,
  })
  if (!done.ok) return badMachineArgs(done.message)
  const { from, version } = done.body
  return ok({
    machine: machine.name,
    from,
    version,
    printed:
      from === version
        ? `${machine.name} has QualityLayer ${version}.`
        : `${machine.name} updated from ${from ?? "none"} to ${version}.`,
  })
}

/** How many agent sessions run on a connected machine. */
export async function machineSessionsCmd(
  ctx: Ctx,
  lock: Lock,
  machine: MachineView,
  path: string,
  rest: string[],
): Promise<Result<unknown>> {
  if (rest.length > 1) return badMachineArgs(MACHINES_USAGE)
  const read = await askMachine(ctx, lock, { method: "GET", path: `${path}/sessions` })
  if (!read.ok) return badMachineArgs(read.message)
  const { running } = read.body
  if (typeof running !== "number")
    return badMachineArgs(`${machine.name} did not answer: ${stateWords(machine)}.`)
  return ok({
    machine: machine.name,
    running,
    printed: `${running} agent ${running === 1 ? "session runs" : "sessions run"} on ${machine.name}.`,
  })
}

export async function removeMachineCmd(
  ctx: Ctx,
  lock: Lock,
  machine: MachineView,
  path: string,
  rest: string[],
): Promise<Result<unknown>> {
  const release = rest.includes("--release")
  const done = await askMachine(ctx, lock, {
    method: "DELETE",
    path,
    body: { release, keepKey: rest.includes("--keep-key") },
    timeoutMs: 240_000,
  })
  return done.ok
    ? ok({
        ...done.body,
        printed: `${machine.name} removed${release ? "; its activation is released" : ""}${done.body.keyRemoved ? "; QualityLayer's key is off it" : ""}.`,
      })
    : badMachineArgs(done.message)
}
