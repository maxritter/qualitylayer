// What a first install downloads and keeps on disk for the code and security checks, in MB (10^6 bytes).
// Downloads are the pinned release assets' published sizes; disk space is measured after an install and
// named only where it was. Measured 21 December 2026 for the versions in `MEASURED_VERSIONS`: a new pin
// needs new numbers (tests/core/setup-size.test.ts).

import { existsSync } from "node:fs"
import type { Ctx } from "../../ctx.ts"
import { SCANNER_IDS } from "./scanners/registry.ts"
import { scannerPath } from "./scanners/setup.ts"
import { type QualityToolPlatform, qualityToolPath, targetFor } from "./setup.ts"

export type SetupSize = { mb: number; diskMb?: number }

export const MEASURED_VERSIONS = {
  qlty: "0.657.0",
  betterleaks: "1.9.0",
  "osv-scanner": "2.7.0",
  zizmor: "1.31.1",
  opengrep: "1.31.0",
} as const

export const SETUP_SIZES: Readonly<Record<string, SetupSize>> = {
  "aarch64-apple-darwin": { mb: 133, diskMb: 483 },
  "x86_64-apple-darwin": { mb: 139 },
  "aarch64-unknown-linux-gnu": { mb: 133 },
  "x86_64-unknown-linux-gnu": { mb: 137 },
  "aarch64-unknown-linux-musl": { mb: 126 },
  "x86_64-unknown-linux-musl": { mb: 130 },
  "x86_64-pc-windows-msvc": { mb: 149 },
}

/** What Setup is about to download here; null once any of the tools is in place, or where none has a build. */
export function setupSize(ctx: Ctx, options: QualityToolPlatform = {}): SetupSize | null {
  const target = targetFor(options)
  const tools = [
    qualityToolPath(ctx, options),
    ...SCANNER_IDS.map((id) => scannerPath(ctx, id, options)),
  ]
  if (target === null || tools.some((path) => path !== null && existsSync(path))) return null
  return SETUP_SIZES[target] ?? null
}
