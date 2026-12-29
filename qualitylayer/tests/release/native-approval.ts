import { basename, isAbsolute, relative, resolve, sep } from "node:path"
import type { RunRecord } from "../../src/core/run/contracts.ts"

export type NativeStartupConsentContext = {
  /** Canonical paths and profile value read from this harness's actual disposable fixture. */
  fixtureRoot: string
  stateHome: string
  profileConfig: string
  profileDefaultMode: unknown
  expectedRun: { id: string; generation: number; cwd: string }
  run: Pick<
    RunRecord,
    "id" | "agent" | "generation" | "cwd" | "settings" | "firstPromptAt" | "status"
  >
  nativeIdentity: { host: "live" | "dead" | "unverified"; lead: "live" | "dead" | "unverified" }
  argv: readonly string[]
}

/** Acknowledges the already-configured native mode only in a verified disposable startup. */
export function configuredBypassStartupInput(
  agent: RunRecord["agent"],
  screen: string,
  context?: NativeStartupConsentContext,
): { dialog: "configured-bypass-notice"; input: string } | null {
  if (!context || agent !== "claude-code") return null
  const { run, expectedRun } = context
  const root = resolve(context.fixtureRoot)
  const contained = (path: string) => {
    if (!isAbsolute(path)) return false
    const part = relative(root, resolve(path))
    return part !== "" && part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part)
  }
  const override = context.argv.filter((arg) =>
    /^--(?:permission-mode|dangerously-skip-permissions|dangerously-bypass-approvals-and-sandbox)(?:=|$)/.test(
      arg,
    ),
  )
  const explicit =
    run.settings?.perm === "bypass" &&
    run.settings.permMode === "bypass" &&
    override.length === 1 &&
    override[0] === "--permission-mode" &&
    context.argv[context.argv.indexOf("--permission-mode") + 1] === "bypassPermissions"
  const inherited =
    run.settings?.perm === "own" &&
    context.profileDefaultMode === "bypassPermissions" &&
    override.length === 0
  if (
    !isAbsolute(context.fixtureRoot) ||
    !basename(root).startsWith("qualitylayer-gate-") ||
    !contained(expectedRun.cwd) ||
    !contained(context.stateHome) ||
    !contained(context.profileConfig) ||
    !expectedRun.id ||
    run.id !== expectedRun.id ||
    run.generation !== expectedRun.generation ||
    run.cwd !== expectedRun.cwd ||
    run.agent !== agent ||
    !["starting", "running"].includes(run.status) ||
    run.firstPromptAt !== undefined ||
    (!explicit && !inherited) ||
    context.nativeIdentity.host !== "live" ||
    context.nativeIdentity.lead !== "live"
  )
    return null
  const lines = screen.trimEnd().split(/\r?\n/)
  if (lines.at(-1)?.trim() !== "Enter to confirm · Esc to cancel") return null
  const headers = lines.filter(
    (line) => line.trim() === "WARNING: Claude Code running in Bypass Permissions mode",
  )
  if (headers.length !== 1) return null
  const header = lines.indexOf(headers[0] ?? "")
  if (/^\s*(?:>|```)/m.test(screen)) return null
  if (/\b(?:example|quoted|history)\b/i.test(lines.slice(0, header).join("\n"))) return null
  if (/Would you like to run|Accept terms|Sign in|Consent to auto mode/i.test(screen)) return null
  const text = lines.slice(header).join(" ").replace(/\s+/g, " ")
  if (
    !text.includes(
      "In Bypass Permissions mode, Claude Code will not ask for your approval before running potentially dangerous commands.",
    ) ||
    !text.includes(
      "This mode should only be used in a sandboxed container/VM that has restricted internet access and can easily be restored if damaged.",
    ) ||
    !text.includes(
      "By proceeding, you accept all responsibility for actions taken while running in Bypass Permissions mode.",
    ) ||
    !text.split(" ").some((word) => word === "https://code.claude.com/docs/en/security")
  )
    return null
  const choices = lines.filter((line) => /^\s*[❯›]?\s*(?:No, exit|Yes, I accept)\s*$/.test(line))
  if (choices.length !== 2) return null
  const selected = choices.filter((line) => /^\s*[❯›]\s*/.test(line))
  if (selected.length !== 1) return null
  if (/^\s*[❯›]\s*No, exit\s*$/.test(selected[0] ?? ""))
    return { dialog: "configured-bypass-notice", input: "\x1b[B\r" }
  if (/^\s*[❯›]\s*Yes, I accept\s*$/.test(selected[0] ?? ""))
    return { dialog: "configured-bypass-notice", input: "\r" }
  return null
}

export const NATIVE_APPROVAL_WAIT_MS = 15_000
export type NativeApprovalWait = {
  kind: "command" | "native-permission"
  source: "screen" | "hook"
  firstSeenAt: string
  lastSeenAt: string
  elapsedMs: number
  resolvedAt?: string
}

/** The measured Codex dialog ends in a confirmation footer, unlike quoted output or history. */
export function activeCommandApproval(agent: RunRecord["agent"], screen: string): boolean {
  if (agent !== "codex") return false
  const lines = screen.trimEnd().split("\n")
  if (lines.at(-1)?.trim() !== "Press enter to confirm or esc to cancel") return false
  const header = lines.findLastIndex(
    (line) => line.trim() === "Would you like to run the following command?",
  )
  if (header < 0) return false
  const prefix = lines.slice(0, header)
  const previous = prefix.findLast((line) => line.trim() !== "")?.trim() ?? ""
  if (/\b(?:example|quoted|history)\b/i.test(previous)) return false
  if (prefix.filter((line) => /^\s*```/.test(line)).length % 2 !== 0) return false
  const dialog = lines.slice(header + 1).join("\n")
  if (/^\s*(?:>|```)/m.test(dialog.replace(/^\s*[›❯]/gm, ""))) return false
  return (
    /^\s*Environment: local\s*$/m.test(dialog) &&
    /^\s*Reason: \S/m.test(dialog) &&
    /^\s*[›❯]\s*[123]\. (?:Yes, proceed \(y\)|Yes, and don't ask again|No, and tell Codex)/m.test(
      dialog,
    ) &&
    /^\s*[›❯]?\s*1\. Yes, proceed \(y\)\s*$/m.test(dialog) &&
    /^\s*[›❯]?\s*3\. No, and tell Codex what to do differently \(esc\)\s*$/m.test(dialog)
  )
}

export class NativeApprovalObserver {
  readonly waits: NativeApprovalWait[] = []
  private active?: NativeApprovalWait
  private hookMarker?: string
  observe(
    agent: RunRecord["agent"],
    screen: string,
    hookWaitSince: string | undefined,
    now: number,
  ) {
    const command = activeCommandApproval(agent, screen)
    const hook = hookWaitSince !== undefined && Number.isFinite(Date.parse(hookWaitSince))
    if (!command && !hook) {
      if (this.active) this.active.resolvedAt = new Date(now).toISOString()
      this.active = undefined
      this.hookMarker = undefined
      return undefined
    }
    const kind = command ? "command" : "native-permission"
    const source = hook ? "hook" : "screen"
    if (
      !this.active ||
      this.active.kind !== kind ||
      this.active.source !== source ||
      (hook && hookWaitSince !== this.hookMarker)
    ) {
      if (this.active) this.active.resolvedAt = new Date(now).toISOString()
      this.active = {
        kind,
        source,
        firstSeenAt: new Date(now).toISOString(),
        lastSeenAt: new Date(now).toISOString(),
        elapsedMs: 0,
      }
      this.waits.push(this.active)
    } else {
      this.active.lastSeenAt = new Date(now).toISOString()
      this.active.elapsedMs = now - Date.parse(this.active.firstSeenAt)
    }
    this.hookMarker = hook ? hookWaitSince : undefined
    return this.active
  }
}
