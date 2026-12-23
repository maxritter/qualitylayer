// Which build of QualityLayer a process is. The version is not enough: every development build
// carries the same one, and a rebuilt App keeps its path. A build is its executable's content,
// so two copies of one build agree and any other build differs.

import { createHash } from "node:crypto"
import { open } from "node:fs/promises"
import type { Env } from "../ctx.ts"
import { addressOverride } from "./install/address-policy.ts"

/** Read in blocks this big: a program is 170 MB, and its small stream chunks took 2.5 times as long. */
const BLOCK = 4 * 1024 * 1024

/** A short fingerprint of the file's bytes (sha-256, the first 16 hex digits). */
export async function fileBuildId(path: string): Promise<string> {
  const file = await open(path, "r")
  try {
    const hasher = createHash("sha256")
    const block = Buffer.allocUnsafe(BLOCK)
    for (;;) {
      const { bytesRead } = await file.read(block, 0, BLOCK, null)
      if (bytesRead === 0) break
      hasher.update(block.subarray(0, bytesRead))
    }
    return hasher.digest("hex").slice(0, 16)
  } finally {
    await file.close()
  }
}

/** True when this process runs from source (`bun run src/main.ts`), not from a compiled binary. */
function runsFromSource(): boolean {
  const script = process.argv[1] ?? ""
  return script.endsWith(".ts") || script.endsWith(".js")
}

let own: Promise<string> | undefined

/** What stands for a build whose program could not be read. It is never judged another build's. */
export const UNREADABLE_BUILD = "unreadable"

/**
 * The fingerprint of a program that may be briefly unreadable: Windows lets a virus scanner or an
 * installer hold a fresh executable, and reading it fails for a moment. A few tries, then the
 * `unreadable` marker; asking for a build's identity never throws, because a server that cannot
 * name its build must still start.
 */
export async function programBuildId(
  path: string,
  options: { tries?: number; pauseMs?: number; read?: (path: string) => Promise<string> } = {},
): Promise<string> {
  const read = options.read ?? fileBuildId
  const tries = options.tries ?? 3
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      return await read(path)
    } catch {
      if (attempt < tries) await Bun.sleep((options.pauseMs ?? 100) * attempt)
    }
  }
  return UNREADABLE_BUILD
}

/**
 * The running build's identity. `QUALITYLAYER_BUILD_ID` names one in the builds that take overrides
 * (the suites use it to stand for two builds); otherwise the executable's content, hashed once. A
 * source run has no binary of its own: its script path stands for it.
 */
export function buildId(env: Env): Promise<string> {
  const named = addressOverride(env, "QUALITYLAYER_BUILD_ID")
  if (named !== undefined && named !== "") return Promise.resolve(named)
  own ??= runsFromSource()
    ? Promise.resolve(`source:${process.argv[1]}`)
    : programBuildId(process.execPath)
  return own
}
