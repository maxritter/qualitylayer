import type { EvidenceSource } from "./screen-evidence.ts"

/** The browser-safe screen comparison carried by Review text and its optional raster stills. */
export type WalkScreen = Partial<EvidenceSource> & {
  key: string
  width: number
  height?: number
  theme: "light" | "dark"
  outcome:
    | "captured"
    | "not captured"
    | "skipped: no browser"
    | `unavailable: ${string}`
    | "omitted: size"
  stale: boolean
  staleReason?: string
  file?: string | null
  /** The picture the Plan's artifact was approved with (`assets/…`), when it has one. */
  approved?: string
  artifact?: { kind: "wireframe" | "html"; source: string }
  image?: string
  built?: string
  /** Preserved per-round built captures so Verify can compare Round N-1 vs Round N side-by-side. */
  rounds?: { round: number; at?: number; built: string; verdict?: string }[]
  verdict: string
}

export const screenSize = (screen: Pick<WalkScreen, "width" | "height">): string =>
  `${screen.width}${screen.height === undefined ? "" : ` × ${screen.height}`} px`
