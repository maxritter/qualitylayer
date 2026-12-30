// Shared config, agent metadata, and project-folder helpers for the demo API (api.ts).

import agents from "../../core/agents/agents.json" with { type: "json" }
import type { AgentHealth } from "../../core/agents/health-types.ts"
import { NATIVE_AGENTS, type NativeAgent } from "../../core/agents/ids.ts"
import type { Artifact } from "../../core/artifact/format.ts"
import { DEFAULT_CONFIG } from "../../core/config-values.ts"
import type { ProjectLooks } from "../../core/project-look.ts"
import type { Config, Project, SubagentModels, TaskDetail } from "../api.ts"
import { demoAccount, demoModelList } from "./agent-setup.ts"
import { artifactThumb } from "./artifact-thumbs.ts"
import { LONG_PROJECT, PROJECTS } from "./fixtures.ts"
import type { DemoVariant } from "./items.ts"
import { ME } from "./person.ts"
import { taskDocument } from "./task/index.ts"

export const clone = <T>(value: T): T => structuredClone(value)

const SETTINGS_KEY = "qualitylayer-demo-settings"

export function savedSettings(): unknown {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null")
  } catch {
    return null
  }
}

export function keepSettings(config: Config) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(config))
  } catch {
    /* Storage is optional. */
  }
}

export function mergeConfig<T extends object>(base: T, patch: unknown): T {
  if (typeof patch !== "object" || patch === null) return base
  const next = { ...base } as Record<string, unknown>
  for (const key of Object.keys(base)) {
    if (!(key in patch)) continue
    const value = (patch as Record<string, unknown>)[key]
    const previous = next[key]
    if (previous !== null && typeof previous === "object" && !Array.isArray(previous))
      next[key] = mergeConfig(previous, value)
    else if (typeof value === typeof previous) next[key] = value
  }
  return next as T
}

const DEMO_AGENT_VERSIONS: Record<NativeAgent, string> = {
  "claude-code": "Claude Code 2.1.302",
  codex: "codex-cli 0.163.0",
  pi: "1.3.0",
  "oh-my-pi": "19.4.9",
  opencode: "opencode v2.0.32",
  cursor: "cursor-agent 2026.10.19",
  grok: "grok 1.0.62",
  antigravity: "agy 1.4.4",
  copilot: "GitHub Copilot CLI 1.0.105.",
}

export function demoAgentHealth(): AgentHealth[] {
  const now = Date.now()
  return NATIVE_AGENTS.map(
    (agent): AgentHealth => ({
      agent,
      status: "available",
      checkedAt: now,
      path: `/example/bin/${agent}`,
      version: DEMO_AGENT_VERSIONS[agent],
      detail: null,
      ...demoAccount(agent, now),
    }),
  )
}

export function demoSubagents(): SubagentModels[] {
  return NATIVE_AGENTS.map((id) => {
    const entry = agents[id]
    const catalog = Object.entries(entry.helperModels).map(([key, name]) => ({ id: key, name }))
    return {
      agent: id,
      label: entry.name,
      file: "Illustrative agent settings",
      ...demoModelList(id, catalog),
      current: null,
      recommended: catalog[0]?.id ?? "",
      effort: null,
      efforts: ["low", "medium", "high", "xhigh"],
      runnable: true,
    }
  })
}

export function pageText(task: TaskDetail, name: string, shared: boolean): string | undefined {
  return (
    task.pages?.find((page) => page.name === name && page.exists)?.body ??
    (shared ? taskDocument(name) : undefined)
  )
}

export const PLAN_LIMITS_ARTIFACT: Artifact = {
  file: "artifacts/plan-limits.html",
  name: "plan-limits",
  scope: "task",
  title: "Plan and limits",
  purpose:
    "The customer's Plan and limits page: use per meter against the limit, saving a limit, and the alert at 80 %",
  changed: "Invalid limits show an error beside the field and keep Save disabled",
  updated: Date.now() - 50 * 60_000,
  sections: [],
  width: 760,
  thumb: artifactThumb("settings"),
  comments: 0,
}

export const PLAN_DESIGNS: Artifact[] = [
  {
    ...PLAN_LIMITS_ARTIFACT,
    file: "artifacts/billing-mode.html",
    name: "billing-mode",
    title: "Billing mode",
    purpose: "Finance moves an account between seats and usage, with both invoices side by side",
    changed: "Every switch asks for a reason, kept in the audit log",
    thumb: artifactThumb("app"),
  },
  {
    ...PLAN_LIMITS_ARTIFACT,
    file: "artifacts/usage-invoice.html",
    name: "usage-invoice",
    title: "Invoice with usage",
    purpose:
      "The customer's invoice: usage priced by tier, the overage, and a correction for a late event",
    changed: "Usage lines open the windows they bill",
    thumb: artifactThumb("form"),
  },
]

export const DEMO_LOOKS: ProjectLooks = {
  order: ["pay", "web", "platform", "cli"],
  projects: {
    pay: { color: "teal", artifacts: ["web:workflow"] },
    web: { color: "olive", label: "website" },
    platform: { color: "plum" },
    cli: { color: "gray", hidden: true },
  },
}

export function initDemoConfig(storyDemo: boolean): Config {
  // New tasks' defaults are optional in Config, so the merge below would drop a saved pin.
  const saved = savedSettings() as Partial<Config> | null
  const defaultFactory = saved?.defaultFactory
  const merged = mergeConfig(
    {
      ...clone(DEFAULT_CONFIG),
      theme: "system",
      agentView: "conversation",
      role: "developer",
      updates: { channel: "stable" },
      profile: { name: ME.name },
      notifications: { gateOpened: false, taskFinished: false, sound: true },
      ...(storyDemo
        ? { secondOpinion: { ...DEFAULT_CONFIG.secondOpinion, enabled: true, agent: "codex" } }
        : {}),
    } as Config,
    saved,
  )
  return defaultFactory &&
    typeof defaultFactory.default === "string" &&
    typeof defaultFactory.projects === "object"
    ? { ...merged, defaultFactory }
    : merged
}

export function initFolderProjects(folderFixture: string | null, variant: DemoVariant): Project[] {
  const folderProjects =
    folderFixture === "zero"
      ? []
      : folderFixture === "one"
        ? clone(PROJECTS.slice(0, 1))
        : clone(PROJECTS)
  if (variant.state === "long" && folderFixture !== "zero") folderProjects.push(clone(LONG_PROJECT))
  if (folderFixture === "checkouts" && folderProjects[0])
    folderProjects[0].paths.push("/demo/acme/payments-worktree")
  return folderProjects
}

export function buildProjectFolderRoutes(folderProjects: Project[], folderFixture: string | null) {
  return {
    projects: async () => clone(folderProjects),
    projectFolders: async () => ({
      folders: [...new Set(folderProjects.flatMap((project) => project.paths))].map((path) => ({
        path,
        available: true,
      })),
      truncated: false,
    }),
    pickProjectFolder: async () => {
      if (folderFixture !== null) throw new Error("Enter a folder path for this example.")
      return {
        kind: "selected" as const,
        folder: { path: "/demo/empty-project", checkout: null, canInitialize: true },
      }
    },
    projectFolder: async (path = "/demo") => {
      if (!path.startsWith("/demo"))
        throw new Error("This illustrative folder does not exist. Choose a folder under /demo.")
      const known = folderProjects.flatMap((project) => project.paths)
      const checkout = known.find((at) => path === at || path.startsWith(`${at}/`)) ?? null
      return {
        path,
        parent: path === "/demo" ? null : "/demo",
        directories:
          path === "/demo"
            ? [
                { name: "empty-project", path: "/demo/empty-project" },
                ...known.map((at) => ({ name: at.slice(6), path: at })),
              ]
            : [],
        truncated: false,
        checkout,
        canInitialize: path === "/demo/empty-project",
      }
    },
    chooseProjectFolder: async (path: string, initialize = false) => {
      const project = PROJECTS.find((item) =>
        item.paths.some((at) => path === at || path.startsWith(`${at}/`)),
      )
      if (project) return { project: clone(project), path: project.paths[0] ?? path }
      if (path === "/demo/empty-project" && initialize) {
        const made = { id: "empty-demo", name: "empty-project", paths: [path], lastSeen: 1 }
        if (!folderProjects.some((item) => item.id === made.id)) folderProjects.push(made)
        return { project: clone(made), path }
      }
      throw new Error("Choose a checkout or explicitly initialize the illustrative empty folder.")
    },
  }
}
