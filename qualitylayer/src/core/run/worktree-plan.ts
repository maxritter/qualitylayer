// Where a new worktree goes and what it is called. Pure strings, no node: imports, so the App's New
// task and Start the build pages show exactly the folder and branch the server will make.

const SMALL = new Set(["a", "an", "the", "to", "of", "for", "and", "or", "in", "on", "with", "at"])

/** A short slug of a request's words, without the small ones. */
export function worktreeName(prompt: string): string {
  const words = prompt
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "" && !SMALL.has(word))
  let name = ""
  for (const word of words.slice(0, 5)) {
    const next = name === "" ? word : `${name}-${word}`
    if (next.length > 40) break
    name = next
  }
  if (name === "" && words[0] !== undefined) name = words[0].slice(0, 40)
  return name === "" ? "new-task" : name
}

/** The branch namespace follows the explicitly selected task kind. */
export const branchPrefix = (
  type: "feature" | "bugfix" | "chat" | "review",
): "feat/" | "fix/" | "chat/" | "review/" =>
  type === "chat" ? "chat/" : type === "review" ? "review/" : type === "bugfix" ? "fix/" : "feat/"

/** The branch namespace of an approved Plan's build. */
export const BUILD_BRANCH_PREFIX = "ql/"

/** The worktree's name for a task's build: the task's own, without its date. */
export function buildName(slug: string): string {
  let name = slug
    .replace(/^\d{4}-\d{2}-\d{2}-/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 40)
  while (name.endsWith("-")) name = name.slice(0, -1)
  return name === "" ? "build" : name
}

/** Why this cannot be a worktree's name, in a sentence for the person, or null. */
export function worktreeNameProblem(name: string): string | null {
  return /^[a-z0-9][a-z0-9-]{0,39}$/.test(name) && !name.endsWith("-")
    ? null
    : "Use letters, digits and dashes for the worktree name."
}

/**
 * The folder and branch of a new worktree: `<parent>/.qualitylayer-worktrees/<project>-<name>` next
 * to the checkout, and the branch prefix plus the name. Written with string operations so a
 * trailing slash and Windows backslashes both work in the browser and on the server.
 */
export function worktreePlan(
  checkout: string,
  name: string,
  prefix: string,
): { name: string; folder: string; branch: string } {
  const separator = checkout.includes("\\") && !checkout.includes("/") ? "\\" : "/"
  let end = checkout.length
  while (end > 0 && (checkout[end - 1] === "/" || checkout[end - 1] === "\\")) end--
  const trimmed = checkout.slice(0, end)
  const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"))
  const base = trimmed.slice(cut + 1)
  let parent = cut < 0 ? "." : trimmed.slice(0, cut)
  if (parent === "" || /^[A-Za-z]:$/.test(parent)) parent += separator
  const folder = [
    parent.endsWith(separator) ? parent.slice(0, -1) : parent,
    ".qualitylayer-worktrees",
    `${base}-${name}`,
  ].join(separator)
  return { name, folder, branch: `${prefix}${name}` }
}
