// Config patch merging and value settling against known defaults.

import { isNativeAgent } from "./agents/ids.ts"
import {
  type Added,
  AGENTS,
  buildChecks,
  isRecord,
  planningChecks,
  RUN_CHECKS,
  usableLastStart,
} from "./config-rules.ts"
import {
  settleAdded,
  settleAgent,
  settleDefaults,
  settleHelperModels,
} from "./config-settle-agents.ts"
import {
  settleDefaultFactory,
  settleFactoryMigration,
  settleFactoryRoles,
  withRoleModels,
} from "./config-settle-factory.ts"
import { settleSecondOpinion } from "./config-settle-second-opinion.ts"
import {
  ADVISORIES,
  type Advisories,
  AGENT_VIEWS,
  type AgentView,
  ANSWERS,
  type Answers,
  animationsOf,
  type Config,
  CURRENT_DEFAULTS_VERSION,
  designReviewOf,
  EDITORS,
  gateModeOf,
  herdrPanelOf,
  IDLE_STOPS,
  planHandoverOf,
  textSizeOf,
  themeOf,
  UPDATE_CHANNELS,
  type UpdateChannel,
  uiFontOf,
  validOtherAgentArgs as validArgs,
  validAbsolutePath as validPath,
  validOtherAgentProgram as validProgram,
} from "./config-values.ts"
import {
  defaultsVersionOf,
  settleIndependentReviewPatch,
  settleSecurityScansPatch,
} from "./review-modes.ts"
import { isPort } from "./server-port.ts"
import { usageDisplayOf } from "./usage-display.ts"

function merge<T extends Record<string, unknown>>(base: T, patch: unknown): T {
  if (typeof patch !== "object" || patch === null) return base
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (!(key in base)) continue
    const current = base[key]
    if (typeof current === "object" && current !== null && !Array.isArray(current)) {
      out[key] = merge(current as Record<string, unknown>, value)
    } else if (typeof value === typeof current) {
      out[key] = value
    }
  }
  return out as T
}

function nullableChoice<T extends string>(
  patch: unknown,
  key: string,
  held: unknown,
  allowed: readonly T[],
): T | undefined {
  if (isRecord(patch) && key in patch) {
    if (patch[key] === null) return undefined
    if (allowed.includes(patch[key] as T)) return patch[key] as T
  }
  return allowed.includes(held as T) ? (held as T) : undefined
}

/** The update channel: the patch's choice, else the one held (unset until the person chooses). */
function updateChannelOf(patch: unknown, held: unknown): UpdateChannel | undefined {
  const asked = isRecord(patch) && isRecord(patch.updates) ? patch.updates.channel : undefined
  const chosen = (value: unknown) => UPDATE_CHANNELS.find((channel) => channel === value)
  return chosen(asked) ?? chosen(held)
}

function settleLaunch(next: Config["otherAgent"], base: Config["otherAgent"]) {
  return {
    program: validProgram(next.program) ? next.program : base.program,
    args: validArgs(next.args) ? next.args : base.args,
  }
}

function pickIn<T>(value: T, allowed: readonly unknown[], fallback: T): T {
  return allowed.includes(value) ? value : fallback
}

function settlePlanning(base: Config, next: Config, added: Added): Config["planning"] {
  const defaults = settleDefaults(
    base.planning.defaults,
    next.planning.defaults,
    planningChecks(added),
  )
  return { lastStart: usableLastStart(next.planning.lastStart, defaults, added), defaults }
}

/** Merge a patch into a config, keeping only values the config knows. */
export function settleConfig(base: Config, asked: unknown): Config {
  const patch = withRoleModels(asked)
  const next = merge(base, patch)
  const rawPatch = isRecord(patch) ? patch : null
  const addedModels = Object.fromEntries(
    AGENTS.map((agent) => [agent, settleAdded(agent, next.addedModels[agent])]),
  ) as Config["addedModels"]
  for (const key of Object.keys(RUN_CHECKS) as (keyof typeof RUN_CHECKS)[]) {
    if (!(RUN_CHECKS[key] as readonly unknown[]).includes(next[key]))
      Object.assign(next, { [key]: base[key] })
  }
  const factoryRoles = settleFactoryRoles(base.factoryRoles, rawPatch)
  const defaultFactory = settleDefaultFactory(base.defaultFactory, rawPatch)
  const factoryMigration = settleFactoryMigration(base.factoryMigration, rawPatch)
  return {
    ...next,
    defaultsVersion: defaultsVersionOf(next.defaultsVersion, CURRENT_DEFAULTS_VERSION),
    usage: usageDisplayOf(next.usage),
    approvals: nullableChoice<Answers>(patch, "approvals", next.approvals, ANSWERS),
    agentView: nullableChoice<AgentView>(patch, "agentView", next.agentView, AGENT_VIEWS),
    theme: themeOf(next.theme),
    animations: animationsOf(next.animations),
    textSize: textSizeOf(next.textSize),
    uiFont: uiFontOf(next.uiFont),
    artifactAgent: isNativeAgent(next.artifactAgent) ? next.artifactAgent : "planner",
    gateMode: gateModeOf(next.gateMode),
    planHandover: planHandoverOf(next.planHandover),
    herdr: herdrPanelOf(next.herdr),
    designReview: designReviewOf(next.designReview),
    editor: pickIn(next.editor, EDITORS, base.editor),
    addedModels,
    models: settleHelperModels(base.models, next.models),
    sessions: { idleStop: pickIn(next.sessions.idleStop, IDLE_STOPS, base.sessions.idleStop) },
    updates: { channel: updateChannelOf(patch, next.updates.channel) },
    // A port saved by hand outside 1024 to 65535 reads as the default.
    cockpit: {
      ...next.cockpit,
      port: isPort(next.cockpit.port) ? next.cockpit.port : base.cockpit.port,
    },
    agents: Object.fromEntries(
      AGENTS.map((agent) => [agent, settleAgent(agent, base.agents[agent], next.agents[agent])]),
    ) as Config["agents"],
    customEditor: settleLaunch(next.customEditor, base.customEditor),
    otherAgent: settleLaunch(next.otherAgent, base.otherAgent),
    terminal: {
      shell: {
        program: validPath(next.terminal.shell.program)
          ? next.terminal.shell.program
          : base.terminal.shell.program,
        args: validArgs(next.terminal.shell.args)
          ? next.terminal.shell.args
          : base.terminal.shell.args,
      },
    },
    secondOpinion: settleSecondOpinion(
      base.secondOpinion,
      next,
      rawPatch?.secondOpinion,
      addedModels,
    ),
    independentReview: settleIndependentReviewPatch(
      rawPatch?.independentReview,
      base.independentReview.mode,
    ),
    securityScans: settleSecurityScansPatch(
      rawPatch?.securityScans,
      base.securityScans.mode,
      pickIn(
        next.securityScans?.advisories as Advisories,
        ADVISORIES,
        base.securityScans.advisories,
      ),
    ),
    planning: settlePlanning(base, next, addedModels),
    implement: {
      lastAgent: isNativeAgent(next.implement.lastAgent) ? next.implement.lastAgent : "",
      defaults: settleDefaults(
        base.implement.defaults,
        next.implement.defaults,
        buildChecks(addedModels),
      ),
    },
    ...(factoryRoles ? { factoryRoles } : {}),
    ...(defaultFactory ? { defaultFactory } : {}),
    ...(factoryMigration ? { factoryMigration } : {}),
  }
}
