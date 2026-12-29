// Files that steer an agent or run code on someone else's behalf: agent instructions and settings,
// git and editor hooks, package install scripts and CI workflows. A change to one of them crosses a
// trust boundary whatever the Plan's line says: the 2026 npm worms persisted exactly there.

/** Patterns over repository-relative, `/`-separated paths. */
const AGENT_CONTROLS: readonly RegExp[] = [
  /(^|\/)AGENTS\.md$/,
  /(^|\/)CLAUDE\.md$/,
  /(^|\/)GEMINI\.md$/,
  /(^|\/)\.claude\//,
  /(^|\/)\.codex\//,
  /(^|\/)\.cursor\//,
  /(^|\/)\.cursorrules$/,
  /(^|\/)\.gemini\//,
  /(^|\/)\.opencode\//,
  /(^|\/)\.pi\//,
  /(^|\/)\.mcp\.json$/,
  /(^|\/)\.vscode\/(?:tasks|settings|launch)\.json$/,
  /(^|\/)\.husky\//,
  /(^|\/)\.githooks\//,
  /(^|\/)lefthook\.ya?ml$/,
  /(^|\/)\.pre-commit-config\.ya?ml$/,
  /^\.github\/workflows\//,
  /^\.github\/actions\//,
  /(^|\/)action\.ya?ml$/,
  /(^|\/)\.gitlab-ci\.ya?ml$/,
  /(^|\/)\.npmrc$/,
  /(^|\/)\.yarnrc(?:\.yml)?$/,
  /(^|\/)bunfig\.toml$/,
]

/** The changed paths that steer an agent, a hook or CI. */
export function agentControlPaths(paths: readonly string[]): string[] {
  return paths
    .map((path) => path.split("\\").join("/"))
    .filter((path) => AGENT_CONTROLS.some((pattern) => pattern.test(path)))
}
