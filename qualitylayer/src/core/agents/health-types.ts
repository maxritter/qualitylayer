import type { NativeAgent } from "./ids.ts"

/** What an agent's own status command said about the sign-in. `unknown`: it could not be read. */
export type AgentAccount = {
  state: "signed-in" | "signed-out" | "unknown"
  /** The plan the command names ("Claude Max"), or how the agent is signed in ("grok.com"). */
  plan?: string
  /** For an agent that signs in to several providers: how many have credentials. */
  providers?: number
  checkedAt: number
  /** The command that was run, as typed: `claude auth status --json`. */
  source: string
  /** Why the state is unknown when the command was not run at all. */
  note?: string
}

export type AgentHealth = {
  agent: NativeAgent
  status: "available" | "not-found" | "failed" | "not-checked"
  checkedAt: number | null
  path: string | null
  version: string | null
  detail: string | null
  /** The last answer of the agent's own sign-in command; absent until an agent was checked. */
  accountCheck?: AgentAccount | null
  /** `accountCheck` as one line ("Signed in · Claude Max"); null or absent when no check read it. */
  account?: string | null
  /** What the line rests on: the command and the time, or why the command did not answer. */
  accountTitle?: string | null
}

/** The line shown while an agent's sign-in is being read. */
export const SIGNING_IN = "Checking sign-in…"

/** The line Settings and Setup show for an account check, or null when none was made. */
export function accountLabel(account: AgentAccount | null | undefined): string | null {
  if (!account) return null
  if (account.state === "unknown") return "Couldn't tell"
  if (account.providers !== undefined)
    return account.providers === 0
      ? "No providers"
      : `${account.providers} ${account.providers === 1 ? "provider" : "providers"}`
  if (account.state === "signed-out") return "Not signed in"
  return account.plan ? `Signed in · ${account.plan}` : "Signed in"
}

/** What the line rests on, for a tooltip: the command and the time, or the reason it did not run. */
export function accountTitle(account: AgentAccount | null | undefined): string | null {
  if (!account) return null
  const time = new Date(account.checkedAt)
  const at = `${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}`
  if (account.state !== "unknown") return `${account.source}, ${at}`
  return account.note ?? `${account.source} gave no answer at ${at}`
}

/** The fields of a health row that show a check. */
export function accountShown(
  accountCheck: AgentAccount,
): Pick<AgentHealth, "accountCheck" | "account" | "accountTitle"> {
  return {
    accountCheck,
    account: accountLabel(accountCheck),
    accountTitle: accountTitle(accountCheck),
  }
}

export const AGENT_SETUP: Record<NativeAgent, string> = {
  "claude-code": "https://code.claude.com/docs/en/setup",
  codex: "https://developers.openai.com/codex/cli",
  pi: "https://pi.dev/docs/latest/quickstart",
  "oh-my-pi": "https://github.com/can1357/oh-my-pi",
  opencode: "https://opencode.ai/docs/",
  cursor: "https://cursor.com/docs/cli/installation",
  grok: "https://docs.x.ai/build/overview",
  antigravity: "https://antigravity.google/docs/getting-started/",
  copilot: "https://docs.github.com/copilot/how-tos/copilot-cli",
}
