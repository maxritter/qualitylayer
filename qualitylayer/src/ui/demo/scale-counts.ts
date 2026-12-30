// What `?scale=large` puts on each screen (scale.ts). The test pins these numbers.

export const LARGE = {
  projects: 12,
  /** Tasks in the list, the demo's own included. */
  tasks: 91,
  members: 40,
  groups: 5,
  sharedTasks: 40,
  asks: 30,
  libraryProjects: 15,
  artifactsPerProject: 32,
  lessons: 150,
  sessions: 25,
  usageAgents: 8,
  /** Items on the agent's own task list while it builds. */
  todo: 30,
  slices: 8,
  sliceTasks: 5,
  doneMeans: 25,
  decisions: 40,
  questions: 8,
  changedFiles: 120,
  threads: 12,
  checks: 20,
} as const

/** Whether the address asks for the large demo. */
export const largeAsked = (search: string): boolean =>
  new URLSearchParams(search).get("scale") === "large"
