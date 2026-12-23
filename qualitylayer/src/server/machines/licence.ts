/**
 * The licence of an added machine. This computer's paid key goes to the machine through ssh's
 * standard input into `licence activate --key-stdin`, only after the person confirmed: never on a
 * command line, in an environment variable, a log line, a file here or a reply. A computer on a
 * trial sends nothing, and a key whose computers are all in use lets the machine start its own trial.
 */

import { heldIdentity } from "#licence"
import { COMPUTERS_PER_KEY } from "../../core/licensing-client/links.ts"
import type { Ctx } from "../../ctx.ts"
import type { MachineLicence } from "./check.ts"
import { qualitylayer, type Ssh } from "./ssh.ts"
import type { StoredMachine } from "./store.ts"

export type ThisLicence = { kind: "paid"; key: string } | { kind: "trial" } | { kind: "none" }

/** What this computer holds: a paid key (with the key itself), a trial, or nothing. */
export async function thisLicence(ctx: Ctx): Promise<ThisLicence> {
  try {
    const { state, pending } = await heldIdentity(ctx)
    if (state !== null)
      return state.tier === "trial" ? { kind: "trial" } : { kind: "paid", key: state.key }
    // A paid key that waits for the licence service to answer is still this computer's key.
    if (pending !== null) return { kind: "paid", key: pending.key }
  } catch {
    // An unreadable licence file is no key to send.
  }
  return { kind: "none" }
}

/**
 * The computers in use once the machine is added: this one and every machine this computer's key
 * was activated on. A machine on its own trial or another key uses none of the key's computers.
 */
export type Computers = { inUse: number; after: number; of: number; full: boolean }

export function computersOf(machines: readonly Pick<StoredMachine, "activated">[]): Computers {
  const inUse = 1 + machines.filter((machine) => machine.activated === true).length
  return {
    inUse,
    after: Math.min(inUse + 1, COMPUTERS_PER_KEY),
    of: COMPUTERS_PER_KEY,
    full: inUse >= COMPUTERS_PER_KEY,
  }
}

/** What adding does about the licence: activate this key there, or leave the machine to its own. */
export type LicencePlan = "activate" | "full" | "trial" | "kept"

export function planOf(
  mine: ThisLicence["kind"],
  machine: MachineLicence | null,
  computers: Computers,
): LicencePlan {
  if (machine?.state === "active" && (machine.tier === "solo" || machine.tier === "team"))
    return "kept"
  if (mine !== "paid") return "trial"
  return computers.full ? "full" : "activate"
}

export type Activation =
  | { ok: true }
  | { ok: false; reason: "full" }
  | { ok: false; reason: "failed"; message: string }

/** The machine's own words when no computer is free, of this version and of the ones before 16. */
const FULL = /all (?:activation slots are used|\d+ computers of this licence are in use)/i

/**
 * The words of the machine's refusal as plain text, with the key cut out should it ever appear
 * (`key` is empty when no key was sent).
 */
function wordsOf(out: string, key: string, otherwise: string): string {
  try {
    const said = JSON.parse(out) as { error?: { message?: unknown } }
    const message = said.error?.message
    if (typeof message === "string" && message.trim() !== "")
      return Array.from(key === "" ? message : message.split(key).join("…"))
        .filter((char) => (char.codePointAt(0) ?? 0) >= 32)
        .join("")
        .trim()
        .slice(0, 300)
  } catch {
    // Not the command's own reply.
  }
  return otherwise
}

const NOT_ACCEPTED = "QualityLayer there did not accept the key."

/** Activate the key on the machine; it travels on standard input and nowhere else. */
export async function activateOn(ssh: Ssh, target: string, key: string): Promise<Activation> {
  const ran = await ssh.run(
    target,
    qualitylayer(["licence", "activate", "--key-stdin", "--json"]),
    {
      stdin: `${key}\n`,
      timeoutMs: 120_000,
    },
  )
  if (!ran.ok) return { ok: false, reason: "failed", message: ran.reason }
  if (ran.code === 0) return { ok: true }
  const message = wordsOf(ran.out, key, NOT_ACCEPTED)
  return FULL.test(message)
    ? { ok: false, reason: "full" }
    : { ok: false, reason: "failed", message }
}

export type Release = { ok: true } | { ok: false; message: string }

/**
 * Release the machine's own activation, as `licence deactivate` there does. Only a ticked release
 * asks for it; no key is sent, and nothing else on the machine is touched.
 */
export async function releaseOn(ssh: Ssh, target: string): Promise<Release> {
  const ran = await ssh.run(target, qualitylayer(["licence", "deactivate", "--json"]), {
    timeoutMs: 120_000,
  })
  if (!ran.ok) return { ok: false, message: ran.reason }
  if (ran.code === 0) return { ok: true }
  return {
    ok: false,
    message: wordsOf(ran.out, "", "QualityLayer there did not release the activation."),
  }
}
