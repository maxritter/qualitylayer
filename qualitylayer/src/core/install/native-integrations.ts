import { dirname, join } from "node:path"
import { MEMORY_TOOLS } from "../../memory-tools.ts"
import opencode from "../../workflow/native/opencode.ts.tmpl" with { type: "text" }
import pi from "../../workflow/native/pi.ts.tmpl" with { type: "text" }
import { SKILL_NAME } from "./skill-names.ts"
import type { AgentTarget } from "./skills.ts"

export type NativeIntegrationFile = { path: string; text: string }

/**
 * The plugin text with the binary's path and the four memory tools' schemas written in. The launch
 * copy (`launch-hooks.ts`) is the same text with `LAUNCH` true: it reports with `--launch`, and the
 * installed copy steps aside while a launch sets `QUALITYLAYER_SESSION_HOOKS`.
 */
function filled(
  template: string,
  binary: string,
  launch: boolean,
  agent?: AgentTarget["agent"],
): string {
  const tools = JSON.stringify(MEMORY_TOOLS)
  const tuiModule = agent === "oh-my-pi" ? "@oh-my-pi/pi-tui/text/width" : "@earendil-works/pi-tui"
  return template
    .replace('"{{QUALITYLAYER_BIN}}"', () => JSON.stringify(binary))
    .replace('"{{QUALITYLAYER_AGENT}}"', () => JSON.stringify(agent ?? "pi"))
    .replace('"{{PI_TUI_MODULE}}"', () => JSON.stringify(tuiModule))
    .replace('"{{MEMORY_TOOLS}}"', () => tools)
    .replace('"{{QUALITYLAYER_LAUNCH}}"', () => String(launch))
}

/** Agent-owned discovery directories, recorded in the same installation manifest as skills. */
export function nativeIntegrationFiles(
  binary: string,
  target: AgentTarget,
  options: { launch?: boolean } = {},
): NativeIntegrationFile[] {
  const launch = options.launch === true
  switch (target.agent) {
    case "pi":
    case "oh-my-pi":
      return [
        {
          path: join(dirname(target.skills), "extensions", "qualitylayer", "index.ts"),
          text: filled(pi, binary, launch, target.agent),
        },
      ]
    case "opencode":
      return [
        {
          path: join(dirname(target.skills), "plugins", "qualitylayer", "index.ts"),
          text: filled(opencode, binary, launch),
        },
        {
          path: join(dirname(target.skills), "commands", `${SKILL_NAME}.md`),
          text: `---\ndescription: Plan, build or continue a task using QualityLayer\n---\n\nUsing QualityLayer, $ARGUMENTS\n\nRead ${JSON.stringify(join(target.skills, SKILL_NAME, "SKILL.md"))} and follow its instructions for this request.\n`,
        },
      ]
    case "antigravity":
      // Antigravity runs a literal slash command from a workflow file; its skills alone are not one.
      return [
        {
          path: join(dirname(target.skills), "global_workflows", `${SKILL_NAME}.md`),
          text: `---\ndescription: Plan, build or continue a task using QualityLayer\n---\n\nUsing QualityLayer, carry out the request that follows this command.\n\nRead ${JSON.stringify(join(target.skills, SKILL_NAME, "SKILL.md"))} and follow its instructions for this request.\n`,
        },
      ]
    default:
      return []
  }
}
