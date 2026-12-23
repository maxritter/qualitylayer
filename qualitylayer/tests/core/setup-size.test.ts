// The download Setup names is measured for exactly the tools it fetches.
import { expect, test } from "bun:test"
import { SCANNER_IDS, SCANNERS } from "../../src/core/code-quality/scanners/registry.ts"
import { QLTY_ASSETS, QLTY_VERSION } from "../../src/core/code-quality/setup.ts"
import {
  MEASURED_VERSIONS,
  SETUP_SIZES,
  setupSize,
} from "../../src/core/code-quality/setup-size.ts"
import { memCtx } from "../helpers/memCtx.ts"

test("a new tool version needs a new measurement", () => {
  const pinned = Object.fromEntries(SCANNER_IDS.map((id) => [id, SCANNERS[id].version]))
  expect({ qlty: QLTY_VERSION, ...pinned }).toEqual(MEASURED_VERSIONS)
  expect(Object.keys(SETUP_SIZES).sort()).toEqual(Object.keys(QLTY_ASSETS).sort())
})

test("disk space is named only where it was measured, and nothing where no tool has a build", () => {
  const { ctx } = memCtx()
  expect(setupSize(ctx, { platform: "darwin", arch: "arm64" })).toEqual({ mb: 133, diskMb: 483 })
  expect(setupSize(ctx, { platform: "linux", arch: "x64", libc: "gnu" })).toEqual({ mb: 137 })
  expect(setupSize(ctx, { platform: "freebsd", arch: "x64" })).toBeNull()
})
