// What Settings › Agents says about each agent that is not in `agents.json`: the pictures of its
// permission modes, an example for the extra arguments, the folder the agent keeps by default, and
// the words for where its integration stands.

import {
  CircleCheckIcon,
  CircleDashedIcon,
  FileCogIcon,
  HandIcon,
  PencilLineIcon,
  ShieldAlertIcon,
  SparklesIcon,
  TriangleAlertIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import type { AgentHealth } from "../../core/agents/health-types.ts"
import type { NativeAgent } from "../../core/agents/ids.ts"
import type { IntegrationHealth } from "../../core/install/integration.ts"
import { permissionChoices } from "../agent-window/conversation/footer-values.ts"
import type { PickOption } from "../ModelPick.tsx"
import type { Reading } from "./useIntegration.ts"

/** One picture per kind of permission mode, the same in this list and on the footer's chip. */
const PERMISSION_ICON: Record<string, ReactNode> = {
  sliders: <FileCogIcon className="size-3.5" />,
  hand: <HandIcon className="size-3.5" />,
  pencil: <PencilLineIcon className="size-3.5" />,
  sparkles: <SparklesIcon className="size-3.5" />,
  shield: <ShieldAlertIcon className="size-3.5" />,
}

/** The id that means "the agent's own setting": no mode is named for it. */
export const OWN_SETTING = "own"

/**
 * The modes a session may start in by default, including the person's saved Bypass choice.
 */
export function defaultModes(agent: NativeAgent): PickOption[] {
  return permissionChoices(agent).map((choice) => ({
    id: choice.id === "own" ? OWN_SETTING : choice.id,
    name:
      choice.id === "own" && agent !== "claude-code" && agent !== "codex" && agent !== "copilot"
        ? `Its own settings (${choice.label})`
        : choice.label,
    icon: PERMISSION_ICON[choice.icon],
  }))
}

/** A real extra argument for each agent, shown as the field's example. A path is absolute: no shell expands `~`. */
export const ARGUMENT_EXAMPLE: Record<NativeAgent, string> = {
  "claude-code": "--add-dir /Users/me/code/shared",
  codex: "--add-dir /Users/me/code/shared",
  pi: "--thinking high",
  "oh-my-pi": "--thinking high",
  opencode: "--print-logs",
  cursor: "--model auto",
  grok: "--max-turns 40",
  antigravity: "--verbose",
  copilot: "--add-dir /Users/me/code/shared",
}

/**
 * The command that installs an agent when its vendor has no install page to link: shown with Copy
 * for the person to run in their own terminal. QualityLayer never runs it.
 */
export const INSTALL_COMMAND: Partial<Record<NativeAgent, { posix: string; windows: string }>> = {
  grok: {
    posix: "curl -fsSL https://x.ai/cli/install.sh | bash",
    windows: "irm https://x.ai/cli/install.ps1 | iex",
  },
  copilot: {
    posix: "npm install -g @github/copilot",
    windows: "npm install -g @github/copilot",
  },
}

const clientPlatform = (): string =>
  typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent

/** The install command to show for this computer: the PowerShell one on Windows, the shell one elsewhere. */
export function installCommandFor(
  agent: NativeAgent,
  platform: string = clientPlatform(),
): string | undefined {
  const command = INSTALL_COMMAND[agent]
  return command === undefined
    ? undefined
    : platform.startsWith("Win") || platform.includes("Windows")
      ? command.windows
      : command.posix
}

/** Where an agent keeps its folder when Settings names none; only agents whose folder can be moved. */
export const DEFAULT_FOLDER: Partial<Record<NativeAgent, string>> = {
  "claude-code": "~/.claude",
  codex: "~/.codex",
  pi: "~/.pi/agent",
  "oh-my-pi": "~/.omp/agent",
  opencode: "~/.config/opencode",
  grok: "~/.grok",
  copilot: "~/.copilot",
}

/** The number in what `--version` printed: `Claude Code 2.1.302` is `2.1.302`. */
export function versionOf(printed: string | null): string | null {
  if (printed === null) return null
  return /(?:^|\D)(\d+(?:\.\d+)+)/.exec(printed)?.[1] ?? printed
}

/** One agent's integration as the table says it: a few words, an icon, and what it offers. */
export type IntegrationLine = {
  /** `ok` is neutral, `warn` needs the person, `missing` is absent, `unknown` is not read yet or could not be. */
  kind: "ok" | "warn" | "missing" | "unknown"
  text: string
  /** What the row says on hover and to a screen reader beyond its words. */
  detail: string | null
  icon: ReactNode
  /** Repair puts QualityLayer's own part back. */
  repairable: boolean
  /** Reading failed, so asking again is the way on. */
  retry: boolean
}

const MARK = {
  ok: <CircleCheckIcon className="size-3.5" />,
  warn: <TriangleAlertIcon className="size-3.5" />,
  missing: <CircleDashedIcon className="size-3.5" />,
}

const line = (
  kind: IntegrationLine["kind"],
  text: string,
  detail: string | null = null,
  more: Partial<IntegrationLine> = {},
): IntegrationLine => ({
  kind,
  text,
  detail,
  icon: kind === "ok" ? MARK.ok : kind === "warn" ? MARK.warn : MARK.missing,
  repairable: false,
  retry: false,
  ...more,
})

/** The integration of an agent that is on this computer, from what was read (or not). */
function readLine(integration: IntegrationHealth | undefined, reading: Reading): IntegrationLine {
  if (integration === undefined)
    return reading === "reading"
      ? line("unknown", "Checking…")
      : line("unknown", "Could not read", "QualityLayer's part of this agent could not be read.", {
          retry: true,
        })
  if (integration.status === "absent")
    return line(
      "missing",
      "Not set up yet",
      "QualityLayer sets it up once the agent has been started.",
    )
  const gone = integration.items.filter((item) => item.state === "missing")
  if (gone.length > 0)
    return line("warn", "Out of date", gone.map((item) => item.detail ?? item.label).join(" "), {
      repairable: true,
    })
  const kept = integration.items.find((item) => item.state === "kept")
  return line("ok", "Installed", kept?.detail ?? null)
}

/**
 * Where one agent stands: not on this computer, not starting, or QualityLayer's part of it. Until
 * that part has been read it is never "Installed". A file the person changed (`kept`) is theirs
 * and does not make the integration out of date.
 */
export function integrationState(
  health: AgentHealth | undefined,
  integration: IntegrationHealth | undefined,
  reading: Reading,
): IntegrationLine {
  if (health?.status === "not-found") return line("missing", "Not installed", health.detail)
  if (health?.status === "failed") return line("warn", "Needs attention", health.detail)
  return readLine(integration, reading)
}
