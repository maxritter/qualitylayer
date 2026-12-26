// A throwaway release key and a signed SHA256SUMS for the mirrors the installer tests serve. The
// key is made with the real `ssh-keygen` for each run (never the release key, never a key on
// disk in the repository), so a verifier that only agrees with itself cannot pass.
import { afterAll } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

export const RELEASE_NAMESPACE = "qualitylayer-release"

export type Signer = {
  /** The public key line, as an installer takes it. */
  publicKey: string
  /** An armored SSHSIG over `text`, in the release namespace unless another is named. */
  sign(text: string | Uint8Array, namespace?: string): string
}

function run(args: string[]): void {
  const done = Bun.spawnSync(args, { stdin: "ignore" })
  if (done.exitCode !== 0) throw new Error(`${args[0]} failed: ${done.stderr.toString()}`)
}

// A suite makes its signer in a describe or a beforeAll and has no natural place to remove it, so
// the key folders go when the test file ends (and, for the scripts that use this, with the process).
const keyFolders: string[] = []
function removeKeyFolders(): void {
  for (const dir of keyFolders.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // Best effort; the test runner's own temp folder removes what is left.
    }
  }
}
try {
  afterAll(removeKeyFolders)
} catch {
  // Not inside a test file: the exit handler below is all there is.
}
process.once("exit", removeKeyFolders)

/** A new Ed25519 key with no passphrase, named like the release signer. */
export function makeSigner(): Signer {
  const dir = mkdtempSync(join(tmpdir(), "qualitylayer-signer-"))
  keyFolders.push(dir)
  const key = join(dir, "key")
  run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "release@qualitylayer.dev", "-f", key])
  return {
    publicKey: readFileSync(`${key}.pub`, "utf8").trim(),
    sign(text, namespace = RELEASE_NAMESPACE) {
      const file = join(dir, `message-${Math.random().toString(36).slice(2)}`)
      writeFileSync(file, text)
      run(["ssh-keygen", "-Y", "sign", "-q", "-f", key, "-n", namespace, file])
      return readFileSync(`${file}.sig`, "utf8")
    },
  }
}

/** The line that says which version a signed list is for: every release lists its Windows setup. */
export const versionLine = (version: string): string =>
  `${"0".repeat(64)}  QualityLayer-${version}-x64-setup.exe\n`

/** A release's SHA256SUMS: one `<hash>  <name>` line per file; `version` when no setup is among them. */
export function sumsOf(files: Record<string, string | Uint8Array>, version?: string): string {
  const lines = Object.entries(files)
    .map(([name, bytes]) => `${createHash("sha256").update(bytes).digest("hex")}  ${name}\n`)
    .join("")
  return version === undefined ? lines : lines + versionLine(version)
}
