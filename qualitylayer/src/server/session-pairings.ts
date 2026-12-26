// The local links a server wrote down, checked as they are read back after a restart.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"

export type Pairing = { code: string; remember: boolean; keyPaired: boolean; server: string }

const MAX_CODES = 4

export const pairingsPath = (ctx: Ctx) => join(ctx.home, "cockpit.pairings")

function isValidPairing(entry: Pairing | undefined): entry is Pairing {
  if (!entry) return false
  if (typeof entry.remember !== "boolean" || typeof entry.keyPaired !== "boolean") return false
  return /^[A-Za-z0-9_-]{43}$/.test(entry.code) && /^[a-f0-9]{64}$/.test(entry.server)
}

/** The well-formed links by code, one per authority and server. */
export function restoredPairings(pairings: Pairing[]): Map<string, Pairing> {
  const codes = new Map<string, Pairing>()
  for (const entry of pairings.slice(0, MAX_CODES)) {
    if (!isValidPairing(entry)) continue
    const duplicate = [...codes.values()].some(
      (held) =>
        held.server === entry.server &&
        held.remember === entry.remember &&
        held.keyPaired === entry.keyPaired,
    )
    if (!duplicate) codes.set(entry.code, entry)
  }
  return codes
}

export async function readPairings(ctx: Ctx): Promise<Pairing[]> {
  try {
    const bytes = await ctx.fs.readRegularFile?.(pairingsPath(ctx), 4096)
    const stored = bytes ? JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) : []
    if (Array.isArray(stored)) return stored
  } catch {
    // A missing pairing file grants no browser access.
  }
  return []
}
