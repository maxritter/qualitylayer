// Every built-in factory's stops, read from its real file: which stages end in the person's decision,
// whether the page can be older than code, and whether it shows the Plan's proof rows.
import { expect, test } from "bun:test"
import {
  BUILTIN_BLUEPRINT_NAMES,
  readBuiltinBlueprintFiles,
  validateFactoryFiles,
} from "../../src/core/factory/index.ts"
import { stopsOfRun } from "../../src/core/stop/stops.ts"
import type { ResolvedFactoryRun } from "../../src/factory-contracts.ts"

test("fourteen factories have 24 stops, each with its own sentence", async () => {
  const found: Record<string, string[]> = {}
  for (const name of BUILTIN_BLUEPRINT_NAMES) {
    const { spec } = await validateFactoryFiles({
      id: name === "standard" ? "ql/standard" : name,
      builtIn: true,
      relDir: null,
      rawFiles: readBuiltinBlueprintFiles(name).files,
    })
    if (!spec) throw new Error(`${name} does not validate`)
    const stops = stopsOfRun({ pinnedSpec: spec } as unknown as ResolvedFactoryRun)
    for (const stop of stops) expect(stop.ask, `${name}/${stop.id}`).toBeTruthy()
    found[name] = stops.map(
      ({ id, built, planned }) => `${id}${planned ? " · rows" : ""}${built ? " · code" : ""}`,
    )
  }
  expect(found).toMatchObject({
    standard: ["plan · rows", "verify · rows · code"],
    bugfix: ["reproduce", "root-cause · rows", "verify · rows · code"],
    "data-logic-change": ["plan · rows", "verify · rows · code"],
    "version-upgrade": ["try · rows", "verify · rows · code"],
    "performance-fix": ["measure · rows", "verify · rows · code"],
    "docs-and-release": ["audit · rows", "signoff · rows · code"],
    "pr-review-triage": ["findings"],
    "continuous-pr-maintainer": [],
    watcher: [],
  })
  expect(Object.keys(found)).toHaveLength(14)
  expect(Object.values(found).flat()).toHaveLength(24)
})
