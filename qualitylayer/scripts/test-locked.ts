// What `bun run test` can run in a checkout without the encrypted folders: there is no complete
// binary to build and no workflow engine to create or move a task, so the tests that need one of
// them are left out, and so are those in tests/private/.

import { existsSync, readFileSync } from "node:fs"
import { dirname, join, normalize } from "node:path"

export const PRIVATE_TESTS = "tests/private/"
/** The helpers that build or start the complete binary, and the variable that names one. */
const NEEDS_BINARY =
  /QUALITYLAYER_TEST_BINARY|\b(?:ensureBuilt|cachedRepo)\b|"run",\s*"build"|"--test-build"|scripts\/build\//
/** The calls that create a task or move it; a test that does so another way is named below. */
const NEEDS_ENGINE =
  /"#engine"|\b(?:createTask|startTask(?:Cmd)?|taskStart|advance|advanceFactoryRun|provision)\(/
const NEEDS_ENGINE_TOO = new Set([
  "tests/core/factory-task-settings.test.ts",
  "tests/core/integrations-tickets.test.ts",
  "tests/product/story-task-bridge.test.ts",
  "tests/release/page-journey.test.ts",
  "tests/server/board-multi-machine.test.ts",
  "tests/server/board-remote.test.ts",
  "tests/server/factory-pages.test.ts",
  "tests/server/product-design-api.test.ts",
])
const IMPORT =
  /^(?:import|export)\s+(?!type\b)(?:[^"']*?from\s*)?["'](\.[^"']+)["']|\bimport\(\s*["'](\.[^"']+)["']/gm

/** Whether a file, or a test helper or script it imports, holds what `needs` names. */
function reaches(root: string, file: string, needs: RegExp, known: Map<string, boolean>): boolean {
  const before = known.get(file)
  if (before !== undefined) return before
  known.set(file, false)
  const text = readFileSync(join(root, file), "utf8")
  const reached = [...text.matchAll(IMPORT)]
    .map((match) => normalize(join(dirname(file), match[1] ?? match[2] ?? "")))
    // The product's own source never starts a build; only tests and scripts do.
    .filter((path) => /^(?:tests|scripts)[\\/]/.test(path) && existsSync(join(root, path)))
  const found = needs.test(text) || reached.some((path) => reaches(root, path, needs, known))
  known.set(file, found)
  return found
}

/** The files of a selection that run without the encrypted folders, and how many need them. */
export function withoutPrivateParts(
  root: string,
  files: string[],
): { files: string[]; privateTests: number; needBinary: number; needEngine: number } {
  const binary = new Map<string, boolean>()
  const engine = new Map<string, boolean>()
  const readable = files.filter((file) => !file.startsWith(PRIVATE_TESTS))
  const noBinary = readable.filter((file) => !reaches(root, file, NEEDS_BINARY, binary))
  const runs = noBinary.filter(
    (file) => !NEEDS_ENGINE_TOO.has(file) && !reaches(root, file, NEEDS_ENGINE, engine),
  )
  return {
    files: runs,
    privateTests: files.length - readable.length,
    needBinary: readable.length - noBinary.length,
    needEngine: noBinary.length - runs.length,
  }
}
