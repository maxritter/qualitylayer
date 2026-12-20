import { readFile } from "node:fs/promises"
import { join } from "node:path"
import {
  COMPONENTS_ROOT,
  componentIndex,
  generateComponentCatalog,
  INDEX_FILE,
  PACKAGE_ROOT,
  serializeIndex,
} from "./factory-components.ts"

const files = ["tests/components/catalog.test.ts"]

/** Keyless open-component conformance check: verifies index integrity and catalog contracts. */
export async function checkComponents(): Promise<number> {
  const catalog = await generateComponentCatalog("0.0.0-check", COMPONENTS_ROOT)
  const expected = serializeIndex(componentIndex(catalog))
  const committed = await readFile(join(COMPONENTS_ROOT, INDEX_FILE), "utf8").catch(() => "")
  if (committed !== expected) {
    console.error("factory-components/index.json is stale: run `bun run sync:components`")
    return 1
  }
  for (const file of files) {
    const child = Bun.spawn([process.execPath, "test", "--timeout", "15000", file], {
      cwd: PACKAGE_ROOT,
      stdout: "inherit",
      stderr: "inherit",
      env: { ...process.env, QUALITYLAYER_TEST_BINARY: undefined },
    })
    const code = await child.exited
    if (code !== 0) return code
  }
  return 0
}

if (import.meta.main) process.exitCode = await checkComponents()
