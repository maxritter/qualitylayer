// The demonstration's updates and report details, in memory. `?update=ready|waiting|installing|failed`
// opens the demo with an update in that state (nothing, by default); Restart and update then comes back
// updated. `?update=withheld` has a version that came out after the updates ended. `?updated=12.1.0` shows the toast after one. A report opens a prefilled GitHub issue.

import type { Release } from "../../core/update/notes.ts"
import type { Api, Diagnostics, UpdateInfo } from "../api.ts"
import { DEMO_NEXT_VERSION, DEMO_VERSION } from "./version.ts"

export const DEMO_STATES = ["ready", "waiting", "installing", "failed"] as const
type DemoState = (typeof DEMO_STATES)[number]

const NOTES = `### New

- Flexible visual Plans: plain folders with \`plan.md\`, interactive \`.html\` mockups, and \`.mmd\` Mermaid diagrams
- Before / Split / Side-by-Side / After visual comparison with click-to-pin inline comments
- Uncapped embedded terminal dock with one-click Expand / Restore
- Top-bar amber Needs you beacon with click-to-jump popover and inline Action Banner
- Antigravity 5-hour and weekly quota limits right beside Claude Code and Codex

### Fixed

- OS notifications wait for a 2-second confirmation hold, deduplicate across tray and webview, and focus the exact waiting surface
- Archived tasks never display a spurious running status badge
`

const CURRENT = DEMO_VERSION
const AVAILABLE = DEMO_NEXT_VERSION

const RELEASES: Release[] = [
  { version: AVAILABLE, label: AVAILABLE, notes: NOTES },
  {
    version: CURRENT,
    label: CURRENT,
    notes:
      "### New\n\n- A notice tells you when the agent answers your question.\n\n### Fixed\n\n- Reopening the App no longer lands on Home.",
  },
  {
    version: "11.9.2",
    label: "11.9.2",
    notes:
      "### New\n\n- The Cost panel names each agent by its work.\n\n### Fixed\n\n- The step tabs work in a browser tab.",
  },
  {
    version: "11.9.1",
    label: "11.9.1",
    notes: "### Fixed\n\n- Plans keep their diagrams when they are exported.",
  },
]

const checkedAt = () => {
  const day = new Date()
  day.setHours(9, 12, 0, 0)
  return day.getTime()
}

function initialUpdateInfo(asked: string | null): UpdateInfo {
  const start = (DEMO_STATES as readonly string[]).includes(asked ?? "")
    ? (asked as DemoState)
    : null
  return {
    current: CURRENT,
    available: start === null ? null : AVAILABLE,
    notes: start === null ? null : NOTES,
    downloaded: start !== null,
    checkedAt: checkedAt(),
    state: start === null ? "idle" : start === "ready" ? "ready" : start,
    ...(start === "waiting" ? { waitingFor: 2 } : {}),
    ...(start === "failed" ? { error: "signature" } : {}),
    later: false,
    managed: true,
    ...(asked === "withheld"
      ? { withheld: { version: AVAILABLE, until: Date.now() - 20 * 86_400_000 } }
      : {}),
  }
}

function parseWaitedDays(query: URLSearchParams): number | null {
  const raw = query.get("waited")
  const days = Number(raw)
  return raw !== null && Number.isFinite(days) && days >= 0 ? days : null
}

function releasesFor(waited: number | null): Release[] {
  if (waited === null) return RELEASES
  const published = new Date(Date.now() - waited * 86_400_000)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z")
  return RELEASES.map((release) =>
    release.version === AVAILABLE ? { ...release, published } : release,
  )
}

const previewDiagnostics = (page?: string): Diagnostics => ({
  app: CURRENT,
  cli: CURRENT,
  claudeCode: "2.1.302",
  codex: "0.163.0",
  os: "macOS 27.0",
  arch: "arm64",
  ...(page !== undefined ? { page } : {}),
  errors: { count: 0, kinds: [] },
})

const UPDATE_PATCHES: Record<string, () => Partial<UpdateInfo>> = {
  later: () => ({ later: true }),
  check: () => ({ checkedAt: Date.now() }),
  cancel: () => ({ state: "ready" }),
  install: () => ({
    current: AVAILABLE,
    available: null,
    notes: null,
    downloaded: false,
    state: "idle",
    updated: AVAILABLE,
    checkedAt: Date.now(),
  }),
}

export function demoUpdates(search: string, onChange: () => void) {
  const query = new URLSearchParams(search)
  const waited = parseWaitedDays(query)
  let info = initialUpdateInfo(query.get("update"))

  const api: Pick<Api, "update" | "updateAction" | "releases" | "feedbackPreview"> = {
    update: async () => ({ ok: true as const, ...info }),
    updateAction: async (action) => {
      const makePatch = UPDATE_PATCHES[action]
      if (makePatch) {
        info = { ...info, ...makePatch() }
        onChange()
      }
      return { requested: action }
    },
    releases: async () => releasesFor(waited),
    feedbackPreview: async ({ page }) => previewDiagnostics(page),
  }
  return api
}
