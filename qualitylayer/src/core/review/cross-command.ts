// Building headless read-only command lines and clean environments for reviewer processes.

import { dirname } from "node:path"
import type { Reviewer } from "../agents/binary.ts"
import { hasHeadlessReview, headlessCommand } from "./headless.ts"

/** Every review thinks at high effort; it is no setting. An extra planner reads at its own. */
export const REVIEW_EFFORT = "high"

/**
 * A Codex that only reads gets none of the account's connectors: they act on GitHub, mail and chat
 * with the person's sign-in from outside its sandbox, and it reads text others wrote.
 */
export const CODEX_NO_CONNECTORS = ["--disable", "apps", "--disable", "plugins"] as const

/** The headless, read-only command line for one reviewer, streaming JSON events. */
export function reviewCommand(
  ...args: [
    agent: Reviewer,
    binary: string,
    model: string,
    repo: string,
    output: string,
    images?: readonly string[],
    effort?: string,
  ]
): string[] {
  const [agent, binary, model, repo, output, images = [], effort = REVIEW_EFFORT] = args
  return (
    headlessCommand(agent, binary, model, effort, images) ??
    builtInReviewCommand(agent, { binary, model, repo, output, images, effort })
  )
}

/** The review command of the agents whose line is built here rather than named in `agents.json`. */
function builtInReviewCommand(
  agent: Reviewer,
  spec: {
    binary: string
    model: string
    repo: string
    output: string
    images: readonly string[]
    effort: string
  },
): string[] {
  const { binary, model, repo, output, images, effort } = spec
  if (agent === "pi")
    return [
      binary,
      "--print",
      "--mode",
      "json",
      "--model",
      model,
      "--thinking",
      effort,
      "--no-session",
      "--no-mcp",
      "--no-skills",
      "--no-prompt-templates",
      "--no-context-files",
      "--tools",
      "read,grep,find,ls",
      ...images.map((path) => `@${path}`),
    ]
  if (agent === "oh-my-pi")
    return [
      binary,
      "--print",
      "--mode",
      "json",
      "--model",
      model,
      "--thinking",
      effort,
      "--no-session",
      "--no-skills",
      "--no-rules",
      "--no-context-files",
      "--no-tools",
      "--tools",
      "read,grep,glob",
      ...images.map((path) => `@${path}`),
    ]
  if (agent === "opencode")
    return [
      binary,
      "run",
      "--standalone",
      "--agent",
      "plan",
      "--model",
      model.replace(/#[^#]*$/, ""),
      "--format",
      "json",
      ...images.flatMap((path) => ["--file", path]),
    ]
  if (agent === "codex") {
    return [
      binary,
      "exec",
      // `-i` takes a list, so it stands before the flags that end it and the prompt comes last.
      ...images.flatMap((image) => ["-i", image]),
      "-m",
      model,
      "-c",
      `model_reasoning_effort="${effort}"`,
      "--sandbox",
      "read-only",
      ...CODEX_NO_CONNECTORS,
      "--ephemeral",
      "--skip-git-repo-check",
      "--json",
      "-C",
      repo,
      "-o",
      output,
      "-",
    ]
  }
  return [
    binary,
    "-p",
    "--model",
    model,
    "--effort",
    effort,
    "--output-format",
    "stream-json",
    "--verbose",
    "--permission-mode",
    "dontAsk",
    "--allowedTools",
    "Read Grep Glob Bash(git diff:*) Bash(git log:*) Bash(git show:*)",
    // The person's own allow rules count beside these; a denial wins over them.
    "--disallowedTools",
    "Edit Write NotebookEdit",
    "--no-session-persistence",
    // The pictures stand outside the repository: the folder is made readable (last, as it takes a list).
    ...(images.length > 0 ? ["--add-dir", ...new Set(images.map((image) => dirname(image)))] : []),
  ]
}

const knowsItReviews = (agent: Reviewer): boolean =>
  agent === "pi" || agent === "opencode" || hasHeadlessReview(agent)

const STRIPPED_REVIEWER_VARS = [
  "CLAUDECODE",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CODEX_THREAD_ID",
  "PI_SESSION_ID",
  "OPENCODE_SESSION_ID",
  "GROK_SESSION_ID",
  "GROK_HOOK_EVENT",
  "GROK_HOOK_NAME",
  "GROK_WORKSPACE_ROOT",
  "COPILOT_CLI",
  "COPILOT_CLI_BINARY_VERSION",
  "COPILOT_AGENT_SESSION_ID",
  "COPILOT_HOOK_DIR",
  "COPILOT_PROJECT_DIR",
  "ANTIGRAVITY_CONVERSATION_ID",
  "CURSOR_PROJECT_DIR",
  "CURSOR_TRANSCRIPT_PATH",
  "CURSOR_PLUGIN_ROOT",
  "QUALITYLAYER_SESSION",
  "QUALITYLAYER_AGENT",
  "QUALITYLAYER_NATIVE_PID",
  "QUALITYLAYER_OPENCODE_MODEL",
  "QUALITYLAYER_OPENCODE_EFFORT",
  "QUALITYLAYER_OPENCODE_PERMISSION",
  "QUALITYLAYER_OPENCODE_AGENT",
  "QUALITYLAYER_PARENT_SESSION",
  "QUALITYLAYER_PEER_ORIGIN",
  "QUALITYLAYER_RUN",
  // An App launch's own: a reviewer's installed hooks must not be silenced by it.
  "QUALITYLAYER_SESSION_HOOKS",
] as const

/** The reviewer starts as itself; the private marker keeps it owned for run cleanup. */
export function reviewerEnv(agent?: Reviewer): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env }
  for (const name of STRIPPED_REVIEWER_VARS) {
    for (const key of Object.keys(env)) if (key.toUpperCase() === name) delete env[key]
  }
  if (agent !== undefined && knowsItReviews(agent)) env.QUALITYLAYER_REVIEW_READ_ONLY = "1"
  return env
}
