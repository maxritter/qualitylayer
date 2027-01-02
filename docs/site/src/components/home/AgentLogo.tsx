import type { NativeAgent } from "@ql/core/agents/ids";
import { AGENT_LOGOS } from "@ql/ui/kit/marks/agent-logos";

/** An agent's own logo, drawn as the App's AgentMark draws it; only the drawings are imported, not the agent registry. */
export function AgentLogo({ agent }: { agent: NativeAgent }) {
  const logo = AGENT_LOGOS[agent];
  return (
    <span className="mx-logo" data-agent={agent} aria-hidden="true">
      <svg viewBox={logo.viewBox} focusable="false">
        {logo.paths.map((path) => <path key={path.d} d={path.d} fill="currentColor" fillRule={path.fillRule} opacity={path.soft ? 0.32 : undefined} />)}
      </svg>
    </span>
  );
}
