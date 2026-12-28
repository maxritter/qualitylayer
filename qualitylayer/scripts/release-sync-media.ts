#!/usr/bin/env bun
// Website pictures and showcase hashes in one go, in the order they depend on each other.
// Pictures are retaken only for the scenes you name: what looks as before keeps its picture.
//
// Usage:
//   bun run release:sync-media                      # hashes only
//   bun run release:sync-media --only plan,verify   # retake these scenes first

import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const QL_DIR = join(import.meta.dir, "..")
const REPO_ROOT = join(QL_DIR, "..")
const SITE_DIR = join(REPO_ROOT, "docs/site")
const SHOWCASE_PATH = join(SITE_DIR, "src/lib/showcase-shots.json")

function runOrThrow(label: string, cmd: string[], cwd: string): void {
  const started = performance.now()
  console.log(`\n==> ${label}`)
  const proc = Bun.spawnSync(cmd, { cwd, stdout: "inherit", stderr: "inherit" })
  const elapsed = ((performance.now() - started) / 1000).toFixed(1)
  if (proc.exitCode !== 0) {
    throw new Error(`${label} failed after ${elapsed}s (exit ${proc.exitCode})`)
  }
  console.log(`    ok (${elapsed}s)`)
}

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex")
}

function syncShowcaseHashes(): number {
  const current = JSON.parse(readFileSync(SHOWCASE_PATH, "utf8")) as Record<string, string>
  const updated: Record<string, string> = {}
  let changed = 0
  for (const key of Object.keys(current).sort((a, b) => a.localeCompare(b))) {
    const file = join(SITE_DIR, key)
    if (!existsSync(file)) throw new Error(`Missing showcase image: ${file}`)
    const digest = sha256File(file)
    if (digest !== current[key]) changed++
    updated[key] = digest
  }
  if (changed > 0) {
    writeFileSync(SHOWCASE_PATH, `${JSON.stringify(updated, null, 2)}\n`)
  }
  console.log(`showcase-shots.json: ${changed} digest(s) updated`)
  return changed
}

if (import.meta.main) {
  const at = process.argv.indexOf("--only")
  const scenes = at < 0 ? undefined : process.argv[at + 1]
  if (at >= 0 && !scenes) throw new Error("--only needs scene names, such as plan,verify")
  const totalStart = performance.now()

  if (scenes) {
    runOrThrow("screenshots", ["npm", "run", "screenshots", "--", "--only", scenes], SITE_DIR)
  }
  syncShowcaseHashes()
  runOrThrow("check:models", ["bun", "run", "check:models"], QL_DIR)
  runOrThrow("showcase.test.ts", ["npx", "vitest", "run", "src/lib/showcase.test.ts"], SITE_DIR)
  runOrThrow("media:check", ["npm", "run", "media:check"], SITE_DIR)

  const total = ((performance.now() - totalStart) / 1000).toFixed(1)
  console.log(`\nrelease:sync-media complete in ${total}s`)
}
