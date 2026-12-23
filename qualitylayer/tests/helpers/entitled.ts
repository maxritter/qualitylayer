// Lets a fixture's home run work, for tests that are about something else. The runner prepares one
// entitled home (scripts/test-env.ts) and this copies its licence files; no test here can make or
// sign a licence. A direct `bun test` prepares its own beside the binary it built.

import { createHash } from "node:crypto"
import { cpSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { isUnlocked } from "../../scripts/unlocked.ts"

const ROOT = join(import.meta.dir, "..", "..")
const DAY = 86_400_000
/** The key pair that signs test trials: the runner's, or the one beside a development binary. */
const KEY = process.env.QUALITYLAYER_TEST_TRIAL_KEY_FILE ?? join(ROOT, "dist/dev-trial-key.json")

function preparedHome(): string | null {
  const given = process.env.QUALITYLAYER_TEST_ENTITLED_HOME
  if (given !== undefined) return given
  if (!isUnlocked() || !existsSync(KEY)) return null
  // One prepared home for each key: a home signed by another key is refused by the binary.
  const signer = createHash("sha256").update(readFileSync(KEY)).digest("hex").slice(0, 12)
  const home = join(ROOT, "dist", "e2e", `entitled-${signer}`)
  const licence = join(home, ".qualitylayer", "licence.json")
  if (!existsSync(licence) || Date.now() - statSync(licence).mtimeMs > DAY) {
    mkdirSync(home, { recursive: true })
    const made = Bun.spawnSync(["bun", join(ROOT, "scripts", "build", "entitled-home.ts"), home])
    if (made.exitCode !== 0) throw new Error(`no entitled test home: ${made.stderr}`)
  }
  return join(home, ".qualitylayer")
}

/** Copy the prepared licence files into a QualityLayer state folder; without any, it stays unlicensed. */
export function entitleState(state: string): void {
  const from = preparedHome()
  if (from !== null) cpSync(from, state, { recursive: true })
}

/** The same for a home folder, whose state is its `.qualitylayer`. */
export const entitle = (home: string): void => entitleState(join(home, ".qualitylayer"))

/** How a test runs the source CLI with work allowed: the licence part switched on, trusting the test key. */
export function licensedSource(): { args: string[]; env: Record<string, string> } {
  if (!isUnlocked() || !existsSync(KEY)) return { args: [], env: {} }
  const { publicKey } = JSON.parse(readFileSync(KEY, "utf8")) as { publicKey: string }
  return {
    args: ["--conditions=licensed", "--preload", join(ROOT, "scripts/build/dev-cli-preload.ts")],
    env: { QUALITYLAYER_DEV_CLI_PUBKEY: publicKey },
  }
}
