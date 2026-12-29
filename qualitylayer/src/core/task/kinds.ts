// The kinds of task, free of imports so the CLI and the App's browser bundle read the same words.

export type TaskType = "feature" | "bugfix" | "chat" | "review"

/**
 * A Chat and a Review have one step and no workflow: no Plan to approve, no build, no gates. A Chat is a
 * conversation; a Review checks a change that already exists (a pull request or a branch) and reports.
 */
export const isOneStepType = (type: string): boolean => type === "chat" || type === "review"

/** Known task kinds remain distinct; unknown metadata keeps the Feature default. */
export const taskTypeOf = (value: unknown): TaskType =>
  value === "chat" || value === "review" || value === "bugfix" ? value : "feature"
