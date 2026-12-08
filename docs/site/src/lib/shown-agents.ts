import type { NativeAgent } from "@ql/core/agents/ids";

/** The agents the site names, most used first: the agents grid and the hero's rotating name. */
export const SHOWN_AGENTS: [label: string, agent: NativeAgent][] = [
  ["Claude Code", "claude-code"],
  ["Antigravity", "antigravity"],
  ["Codex", "codex"],
  ["Cursor", "cursor"],
  ["Pi", "pi"],
  ["Oh My Pi", "oh-my-pi"],
  ["OpenCode", "opencode"],
  ["Grok", "grok"],
  ["GitHub Copilot", "copilot"],
];
