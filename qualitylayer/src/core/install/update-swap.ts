// Putting a downloaded binary in place of the installed one, and the earlier one back when it cannot set itself up.

import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { chmod, copyFile, mkdir, rm, writeFile } from "node:fs/promises"
import { dirname } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { removeAfterExit } from "../platform.ts"
import { VERSION } from "../version.ts"
import {
  checkedManifest,
  fileHash,
  installerTransaction,
  persistManifest,
  replaceBinary,
} from "./install-common.ts"
import { agentEntry } from "./where.ts"

/** The new binary writes its own skill (the text travels with the version); on failure the kept one returns. */
async function refreshOrRestore(
  binary: string,
  previous: string,
  kept: boolean,
  version: string,
): Promise<Result<void>> {
  const refreshed = spawnSync(binary, ["install", "--refresh", "--json"], {
    env: process.env,
    encoding: "utf8",
  })
  if (refreshed.status === 0) return ok(undefined)
  const restored = kept
    ? await replaceBinary(previous, binary).then(
        () => true,
        () => false,
      )
    : false
  return err({
    code: "bad_args",
    message: restored
      ? `QualityLayer ${version} could not set up its skills and hooks, so ${VERSION} was kept: ${refreshed.stderr || refreshed.stdout}`
      : `updated the binary, but refreshing the skills failed: ${refreshed.stderr || refreshed.stdout}`,
  })
}

async function replaceInstalledBinary(
  ctx: Ctx,
  binary: string,
  bytes: Uint8Array,
): Promise<Result<void>> {
  return installerTransaction(ctx, async (locked, home) => {
    const latest = await checkedManifest(locked, home)
    if (!latest.ok) return latest
    if (latest.data === null)
      return err({
        code: "bad_args",
        message: "the installation was removed during update; retry install",
      })
    const temporary = `${binary}.qualitylayer-new`
    await mkdir(dirname(binary), { recursive: true })
    await writeFile(temporary, bytes)
    await chmod(temporary, 0o755)
    const retired = await replaceBinary(temporary, binary)
    const retiredHash = retired === null ? null : await fileHash(retired)
    if (retired !== null && retiredHash !== null)
      await persistManifest(locked, {
        ...latest.data,
        entries: [...latest.data.entries, { kind: "file", path: retired, sha256: retiredHash }],
      })
    return ok(undefined)
  })
}

export async function swapBinary(
  ctx: Ctx,
  version: string,
  bytes: Uint8Array,
): Promise<Result<void>> {
  const binary = agentEntry(ctx)
  const previous = `${binary}.qualitylayer-previous`
  const kept = existsSync(binary) ? await copyFile(binary, previous).then(() => true) : false
  const replaced = await replaceInstalledBinary(ctx, binary, bytes)
  if (!replaced.ok) {
    if (kept) await rm(previous, { force: true })
    return replaced
  }
  const refreshed = await refreshOrRestore(binary, previous, kept, version)
  if (!refreshed.ok) return refreshed
  if (kept) await rm(previous, { force: true }).catch(() => removeAfterExit(previous))
  return ok(undefined)
}
