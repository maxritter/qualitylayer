export type LaunchWorkspaceValue = {
  works: "checkout" | "branch" | "worktree"
  branch: string
  worktreePath: string
}

/** Git remains authoritative; this catches the names it would refuse before anything starts. */
export function invalidBranchName(branch: string): boolean {
  if (!branch || branch.startsWith("-") || /[\s~^:?*[\\]/.test(branch)) return true
  const forbiddenSubstrings = ["..", "@{", "//"]
  if (forbiddenSubstrings.some((part) => branch.includes(part))) return true
  return (
    branch.startsWith("/") ||
    branch.endsWith("/") ||
    branch.endsWith(".") ||
    branch.endsWith(".lock")
  )
}

/**
 * Why this checkout is contested: files this Plan changes hold uncommitted edits here (`overlap`),
 * another agent session works in it, or it holds work from elsewhere.
 */
export type LaunchContested = { kind: "overlap" | "session" | "changes"; count?: number }

/** The line under the workspace summary: a recommendation for a worktree, the cost for anything else. */
export function launchContestedLine(
  contested: LaunchContested,
  works: LaunchWorkspaceValue["works"],
) {
  const count = contested.count ?? 0
  // A new worktree starts from HEAD, so it never has these edits: the build stays here to keep them.
  if (contested.kind === "overlap") {
    const files = `${count} ${count === 1 ? "file" : "files"}`
    return works === "worktree"
      ? `A new worktree starts without the uncommitted edits to ${files} this Plan changes.`
      : `${files} this Plan changes ${count === 1 ? "has" : "have"} uncommitted edits here, so the build stays in this checkout to keep them.`
  }
  const lead =
    contested.kind === "session"
      ? "another agent session is working in this checkout."
      : `${count} ${count === 1 ? "file here has" : "files here have"} uncommitted changes from other work.`
  return works === "worktree"
    ? `Recommended: ${lead}`
    : `${lead.charAt(0).toUpperCase()}${lead.slice(1)} Commits from both may wait for each other.`
}
