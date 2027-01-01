import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { folderDoc, taskRoles } from "../src/core/docs/names.ts"
import { makeTasks } from "../src/ui/demo/fixtures.ts"
import { FLAGSHIP_STAGES, type FlagshipStage } from "../src/ui/demo/flagship.ts"
import { DEMO_TASK_ID } from "../src/ui/demo/task/index.ts"
import { routeHash } from "../src/ui/hooks.ts"
import { SECTIONS } from "../src/ui/settings/sections.ts"
import type { Ramp } from "./check-overflow-page.ts"

export const WIDTHS = [1440, 1024, 820] as const
export const SIDEBAR_WIDTHS = [200, 232] as const
export const DEFAULT_SIDEBAR = 232
export const HEIGHT = 900
export const LONG_TEAM_NAME = "Harbor Supply Payments Platform Engineering"
export const BASELINE_FILE = join(import.meta.dir, "type-baseline.json")

const STAGES: readonly FlagshipStage[] = FLAGSHIP_STAGES
const SETTINGS_TABS = SECTIONS.map((section) => section.id)
const TASK_VIEWS = ["checkpoint", "implement", "verify"]
const SIDEBAR_CONTENT = [
  "moment",
  "scale",
  "story",
  "tier",
  "limits",
  "usage",
  "chat",
  "run",
  "native-agent",
  "screen",
]
const BASELINE_NOTE =
  "Off-ramp type the App renders today, reviewed. A new size, weight or line height off DESIGN.md's ramp fails check:overflow. `bun scripts/check-overflow.ts --update-baseline` after a full run only removes entries the App no longer shows; adding one is a reviewed hand edit (candidates: --write-baseline-candidate <file>)."

export type Group = {
  stage: FlagshipStage
  workspace: "personal" | "team"
  hashes: string[]
  menus?: boolean
}

export type ModelView = { pages: string[]; url: string; sidebars: number[] }

function docsOf(onlyTask?: string): string[][] {
  const main = [DEMO_TASK_ID, ...taskRoles("feature").map((role) => folderDoc(role)), ...TASK_VIEWS]
  const others = makeTasks().map((t) => {
    const docs = new Set<string>()
    for (const d of t.docs) if (d.exists) docs.add(d.name)
    return [t.id, ...docs, ...TASK_VIEWS]
  })
  return [main, ...others].filter(([id]) => onlyTask === undefined || id === onlyTask)
}

export function groups(): Group[] {
  const taskHashes = (onlyTask?: string) =>
    docsOf(onlyTask).flatMap(([id, ...docs]) => [
      routeHash({ view: "task", id: id as string, doc: null }),
      ...docs.map((doc) => routeHash({ view: "task", id: id as string, doc })),
    ])
  const out: Group[] = []
  for (const stage of STAGES) {
    const first = stage === STAGES[0]
    out.push({
      stage,
      workspace: "personal",
      menus: first,
      hashes: [
        "#/",
        ...taskHashes(first ? undefined : DEMO_TASK_ID),
        ...(first ? SETTINGS_TABS.map((tab) => routeHash({ view: "settings", tab })) : []),
      ],
    })
  }
  return out
}

export function modelViews(root: string): ModelView[] {
  const coverageFiles = ["app-model", "workflow"].map((model) =>
    join(root, "artifacts", "app", model, "coverage.json"),
  )
  type Entry = { status?: string; demo?: string | null }
  const pages = coverageFiles
    .filter((file) => existsSync(file))
    .flatMap((file) =>
      Object.entries(
        (JSON.parse(readFileSync(file, "utf8")) as { pages?: Record<string, Entry> }).pages ?? {},
      ),
    )
  const byState = new Map<string, ModelView>()
  const sidebarSeen = new Set<string>()
  for (const [page, entry] of pages) {
    if (entry.status === "exploration" || typeof entry.demo !== "string") continue
    const at = new URL(entry.demo, "http://app-model.local")
    const state = `${[...at.searchParams]
      .map(([k, v]) => `${k}=${v}`)
      .sort()
      .join("&")}${at.hash}`
    const known = byState.get(state)
    if (known) {
      known.pages.push(page)
      continue
    }
    const content = SIDEBAR_CONTENT.map((k) => at.searchParams.get(k) ?? "").join("|")
    const view: ModelView = {
      pages: [page],
      url: `/${at.search}${at.hash}`,
      sidebars: sidebarSeen.has(content) ? [DEFAULT_SIDEBAR] : [DEFAULT_SIDEBAR, 200],
    }
    sidebarSeen.add(content)
    byState.set(state, view)
  }
  return [...byState.values()]
}

export const wantedView = (view: ModelView, only: string) =>
  only === "" || view.pages.some((p) => p.includes(only)) || view.url.includes(only)

export function readRamp(root: string): Ramp {
  const design = readFileSync(join(root, "DESIGN.md"), "utf8")
  const tokens = /^typography:\n([\s\S]*?)^\S/m.exec(design)?.[1] ?? ""
  const sizes = [...tokens.matchAll(/fontSize:\s*"([\d.]+)px"/g)].map((m) => Number(m[1]))
  const weights = [...tokens.matchAll(/fontWeight:\s*(\d+)/g)].map((m) => Number(m[1]))
  if (sizes.length === 0 || weights.length === 0)
    throw new Error("DESIGN.md has no typography tokens: update check-overflow.ts")
  return {
    sizes: [...new Set([...sizes, 12])],
    weights: [...new Set(weights)],
    lineHeight: [1, 1.8],
  }
}

export function readBaseline(): string[] {
  if (!existsSync(BASELINE_FILE)) return []
  const file = JSON.parse(readFileSync(BASELINE_FILE, "utf8")) as { entries?: string[] }
  return file.entries ?? []
}

export const beyondBaseline = (seen: Iterable<string>, baseline: readonly string[]) =>
  [...seen].filter((key) => !baseline.includes(key)).sort()

export const shrunkBaseline = (baseline: readonly string[], seen: ReadonlySet<string>) =>
  baseline.filter((key) => seen.has(key))

export function writeBaseline(path: string, entries: readonly string[]) {
  writeFileSync(
    path,
    `${JSON.stringify({ $comment: BASELINE_NOTE, entries: [...entries].sort() }, null, 2)}\n`,
  )
}
