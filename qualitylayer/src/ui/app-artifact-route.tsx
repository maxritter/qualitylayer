// One artifact's page as the shell opens it, with the agent that works on it.

import { AGENT_NAMES, isNativeAgent } from "../core/agents/ids.ts"
import { artifactDefault } from "../core/artifact/recipient.ts"
import { ArtifactAgentBinding } from "./ArtifactAgentBinding.tsx"
import type { AppRoutesProps } from "./app-route-props.ts"
import { ArtifactRoute } from "./artifacts/ArtifactRoute.tsx"
import { RestoredRouteContext, type Route } from "./hooks.ts"
import { ArtifactDefaults } from "./quick-ask/agent-start.ts"
import { availableLaunchAgents, preferredLaunchAgent } from "./run/AgentLaunchFields.tsx"

export function ArtifactPageRoute({
  p,
  route,
}: {
  p: AppRoutesProps
  route: Extract<Route, { view: "artifact" }>
}) {
  const preferred = artifactDefault(
    p.config,
    preferredLaunchAgent(p.subagents),
    availableLaunchAgents(p.subagents),
  )
  // The agent working on the artifact, else the one its panel starts: the chip and the quick field
  // name the same agent.
  const artifactAgent = p.artifactRun?.agent ?? (preferred === "other" ? null : preferred)
  return (
    <RestoredRouteContext.Provider value={p.restored}>
      <ArtifactDefaults.Provider value={p.config ?? null}>
        <ArtifactRoute
          api={p.api}
          route={route}
          overview={p.artifactsOverview}
          projects={p.allProjects}
          tasks={p.allTasks}
          looks={p.looks}
          version={p.artifactsVersion}
          go={p.go}
          width={p.width}
          compact={p.width <= 820}
          railSize={p.railFit}
          resizing={p.resizing}
          onResizing={p.setResizing}
          fullScreen={p.fullScreen}
          onFullScreen={p.askFullScreen}
          menu={p.artifactMenu}
          artifactAgentName={isNativeAgent(artifactAgent) ? AGENT_NAMES[artifactAgent] : undefined}
          artifactAgentId={artifactAgent}
          artifactAgentRunning={
            p.artifactRun !== null &&
            ["starting", "running", "stopping"].includes(p.artifactRun.status)
          }
          artifactAgent={({ address, title }) => (
            <ArtifactAgentBinding
              key={`${address.scope}:${address.id}:${address.file}`}
              address={address}
              title={title}
              onAddress={p.bindArtifact}
            />
          )}
        />
      </ArtifactDefaults.Provider>
    </RestoredRouteContext.Provider>
  )
}
